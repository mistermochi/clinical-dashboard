// Files staged ops (+ link rewrites) as one atomic PR (split from github.ts).

import { GH_REPO, type CreatedLink, type GithubConnection } from "./base";
import { fetchBranchHead, fetchRepoFile, type PanelPullRequest, type RawPull } from "./panel-prs";
import { encodeBase64Utf8, gh } from "./transport";
import { RefRejectedError, UpdateConflictError, atomicCommitEntries, type AtomicTreeEntry } from "./update-pr";
import type { TreeResponse } from "./vault";

/* ---------- Files Phase 2/3: staged ops (+ link rewrites) -> one atomic PR ---------- */

export interface FilesTreeEntry {
  path: string;
  /** Blob SHA to reuse; null with no content deletes the path. */
  sha: string | null;
  content?: string;
  fromPath?: string;
  /** Expected blob SHA of the origin file on the target tree; a
   * mismatch means the vault moved since staging — stop, never force. */
  baseSha?: string;
  /** Content intentionally replaces an existing file (staged edit /
   * link rewrite); without it, existing different content clashes. */
  overwrite?: boolean;
}

export interface FilesPullRequestResult extends CreatedLink {
  branch: string;
  reusedPr: boolean;
  commitSha: string;
  entriesApplied: number;
}

export function panelFilesBranch(date: string): string {
  return `panel/files-${date}`;
}

/** Open panel/files-* PRs, newest first (branch reuse discovery). */
export async function listOpenFilesPullRequests(
  conn: GithubConnection,
): Promise<PanelPullRequest[]> {
  const found: PanelPullRequest[] = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await gh<RawPull[]>(
      conn.token,
      `/repos/${GH_REPO}/pulls?state=open&per_page=100&page=${page}`,
    );
    for (const pr of batch) {
      const branch = pr.head?.ref ?? "";
      if (!/^panel\/files-\d{4}-\d{2}-\d{2}/.test(branch)) continue;
      if (pr.head?.repo?.full_name && pr.head.repo.full_name !== GH_REPO)
        continue;
      found.push({
        number: pr.number,
        url: pr.html_url,
        branch,
        body: pr.body ?? "",
        updatedAt: pr.updated_at ?? "",
      });
    }
    if (batch.length < 100) break;
  }
  return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Recursive tree of a ref as path -> blob SHA. */
async function fetchTreeMap(
  conn: GithubConnection,
  ref: string,
): Promise<Map<string, string>> {
  const result = await gh<TreeResponse>(
    conn.token,
    `/repos/${GH_REPO}/git/trees/${ref
      .split("/")
      .map(encodeURIComponent)
      .join("/")}?recursive=1`,
  );
  if (result.truncated)
    throw new UpdateConflictError(
      "Stopped — GitHub truncated the vault tree, so the staged changes could not be verified safely. Nothing was submitted; your staged changes are kept.",
    );
  const map = new Map<string, string>();
  for (const item of result.tree)
    if (item.type === "blob") map.set(item.path, item.sha);
  return map;
}

async function attemptFilesPullRequest(
  conn: GithubConnection,
  input: {
    entries: FilesTreeEntry[];
    summaryLines: string[];
    date: string;
    reuseBranch?: string | null;
  },
): Promise<FilesPullRequestResult> {
  const [mainRef, openPrs] = await Promise.all([
    gh<{ object: { sha: string } }>(
      conn.token,
      `/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(conn.baseBranch)}`,
    ),
    listOpenFilesPullRequests(conn),
  ]);
  const mainSha = mainRef.object.sha;

  /* Branch: the recorded open PR's, else any open files PR, else
     panel/files-<date> (timed suffix if a merged/closed one exists). */
  let existingPr =
    openPrs.find((pr) => pr.branch === input.reuseBranch) ??
    (input.reuseBranch ? null : (openPrs[0] ?? null));
  let branch: string;
  let branchExists: boolean;
  let parentSha: string;
  if (existingPr) {
    branch = existingPr.branch;
    branchExists = true;
    const head = await fetchBranchHead(conn, branch);
    if (!head)
      throw new UpdateConflictError(
        `Stopped — the branch for open PR #${existingPr.number} no longer exists on GitHub, so nothing was submitted and your staged changes are kept. Close that PR on GitHub, then review again to open a fresh one.`,
      );
    parentSha = head;
  } else {
    const candidate = input.reuseBranch ?? panelFilesBranch(input.date);
    const candidateHead = await fetchBranchHead(conn, candidate);
    if (candidateHead === null) {
      branch = candidate;
      branchExists = false;
      parentSha = mainSha;
    } else {
      const owner = GH_REPO.split("/")[0] ?? "";
      const branchPrs = await gh<RawPull[]>(
        conn.token,
        `/repos/${GH_REPO}/pulls?state=all&per_page=10&head=${encodeURIComponent(`${owner}:${candidate}`)}`,
      );
      if (branchPrs.length > 0) {
        const suffix = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
        branch = `${panelFilesBranch(input.date)}-${suffix}`;
        branchExists = false;
        parentSha = mainSha;
        existingPr = null;
      } else {
        // Commit landed earlier but PR creation failed: reuse.
        branch = candidate;
        branchExists = true;
        parentSha = candidateHead;
      }
    }
  }

  /* Verify entries against the tree they will land on. Already-applied
     entries drop out (idempotent retry); genuine clashes stop named. */
  const targetTree = await fetchTreeMap(
    conn,
    branchExists ? branch : conn.baseBranch,
  );
  const atomic: AtomicTreeEntry[] = [];
  const conflicts: string[] = [];
  for (const entry of input.entries) {
    // A rename staged offline may carry sha:null + fromPath (blob
    // unknown until sync); only a bare sha:null is a delete.
    const isDelete =
      entry.sha === null && entry.content === undefined && !entry.fromPath;
    if (isDelete) {
      if (targetTree.has(entry.path))
        atomic.push({ path: entry.path, sha: null });
      continue;
    }
    const existingSha = targetTree.get(entry.path);
    if (entry.content !== undefined) {
      if (existingSha !== undefined) {
        let same = false;
        try {
          const current = await fetchRepoFile(
            conn,
            entry.path,
            branchExists ? branch : undefined,
          );
          same = current.raw === entry.content;
        } catch {
          same = false;
        }
        if (same) continue; // already applied (idempotent retry)
        // A guarded overwrite (link rewrite / staged edit) may
        // replace the file only while it is still the version the
        // rewrite was computed from.
        if (
          entry.overwrite &&
          (!entry.baseSha || entry.baseSha === existingSha)
        ) {
          atomic.push({
            path: entry.path,
            contentBase64: encodeBase64Utf8(entry.content),
          });
        } else conflicts.push(entry.path);
        continue;
      }
      // Renamed-and-rewritten file: the source must still be the
      // version the rewrite was computed from.
      if (
        entry.fromPath &&
        entry.baseSha &&
        targetTree.get(entry.fromPath) !== entry.baseSha
      ) {
        conflicts.push(entry.fromPath);
        continue;
      }
      atomic.push({
        path: entry.path,
        contentBase64: encodeBase64Utf8(entry.content),
      });
      continue;
    }
    const sha =
      entry.sha ??
      (entry.fromPath ? (targetTree.get(entry.fromPath) ?? null) : null);
    if (!sha) {
      conflicts.push(entry.fromPath ?? entry.path);
      continue;
    }
    if (existingSha !== undefined) {
      if (existingSha === sha) continue; // already applied
      // Guarded replace: the add lands on a path whose file moved
      // away in the same batch (trash-then-recreate and friends);
      // baseSha names the file being replaced on the target tree.
      if (entry.overwrite && entry.baseSha === existingSha) {
        if (
          entry.fromPath &&
          entry.fromPath !== entry.path &&
          targetTree.get(entry.fromPath) !== sha
        ) {
          conflicts.push(entry.fromPath);
          continue;
        }
        atomic.push({ path: entry.path, sha });
      } else conflicts.push(entry.path);
      continue;
    }
    // Rename/duplicate source changed or vanished since staging:
    // reusing the old blob would silently revert it — stop named.
    if (entry.fromPath && targetTree.get(entry.fromPath) !== sha) {
      conflicts.push(entry.fromPath);
      continue;
    }
    atomic.push({ path: entry.path, sha });
  }
  if (conflicts.length)
    throw new UpdateConflictError(
      `Stopped — the vault changed since these changes were staged (${conflicts
        .slice(0, 5)
        .join(", ")}${conflicts.length > 5 ? ` +${conflicts.length - 5} more` : ""}). Nothing was submitted and your staged changes are kept; refresh the vault, check the tree, then review again.`,
    );

  const summary = [
    ...input.summaryLines.map((line) => `- ${line}`),
    "",
    `- Based on: ${conn.baseBranch} (${mainSha.slice(0, 7)})`,
  ];
  let commitSha = parentSha;
  if (atomic.length) {
    commitSha = await atomicCommitEntries(conn, {
      branch,
      branchExists,
      parentSha,
      entries: atomic,
      message: `Files: ${input.summaryLines.length} staged change${input.summaryLines.length === 1 ? "" : "s"} (${input.date})`,
    });
  }

  if (existingPr) {
    if (atomic.length) {
      try {
        await gh(conn.token, `/repos/${GH_REPO}/pulls/${existingPr.number}`, {
          method: "PATCH",
          body: {
            body: [
              existingPr.body.trimEnd(),
              "",
              "---",
              "",
              `Follow-up file changes on ${input.date}:`,
              "",
              ...summary,
            ]
              .join("\n")
              .trim(),
          },
        });
      } catch {
        /* the commit already updated the PR */
      }
    }
    return {
      number: existingPr.number,
      url: existingPr.url,
      branch,
      reusedPr: true,
      commitSha,
      entriesApplied: atomic.length,
    };
  }

  const pr = await gh<{ number: number; html_url: string }>(
    conn.token,
    `/repos/${GH_REPO}/pulls`,
    {
      method: "POST",
      body: {
        title: `Files: ${input.summaryLines.length} change${input.summaryLines.length === 1 ? "" : "s"} — ${input.date}`,
        head: branch,
        base: conn.baseBranch,
        body: [
          `File changes staged in the Clinical Notes panel on ${input.date}.`,
          "",
          ...summary,
          "",
          "Merge to apply; edit or close if not wanted. Nothing was committed to the base branch.",
        ].join("\n"),
      },
    },
  );
  return {
    number: pr.number,
    url: pr.html_url,
    branch,
    reusedPr: false,
    commitSha,
    entriesApplied: atomic.length,
  };
}

/**
 * Staged file ops as ONE atomic Git Data commit on panel/files-<date>,
 * reusing the open files PR's branch for follow-up batches. Entries
 * are verified against the target tree first; a vault that moved
 * underneath the staging stops named with nothing submitted. Never
 * commits to the base branch, never forces. Offline queue rows sync
 * through this same function.
 */
export async function createFilesPullRequest(
  conn: GithubConnection,
  input: {
    entries: FilesTreeEntry[];
    summaryLines: string[];
    date: string;
    reuseBranch?: string | null;
  },
): Promise<FilesPullRequestResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await attemptFilesPullRequest(conn, input);
    } catch (e) {
      if (!(e instanceof RefRejectedError)) throw e;
      if (attempt === 1)
        throw new UpdateConflictError(
          "Stopped — the files branch changed on GitHub at the same moment you submitted, so nothing was submitted and your staged changes are kept. Review again to retry.",
        );
    }
  }
  throw new Error("Could not submit. Try again.");
}
