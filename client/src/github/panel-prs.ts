// Panel pull requests: list/fetch, snapshots, review and cite PRs (split from github.ts).

import { GH_REPO, slugify, todayLocal, type CreatedLink, type GithubConnection } from "./base";
import { GithubError } from "./errors";
import { appendReferencesToNote, updateReviewFrontmatter } from "./frontmatter";
import { decodeBase64Utf8, encodeBase64Utf8, encodePath, gh } from "./transport";
import type { ContentsFile } from "./vault";

/** Create a panel branch from the base branch; same-day repeats get a timed suffix. */
async function createPanelBranch(
  conn: GithubConnection,
  baseBranchName: string,
): Promise<string> {
  const ref = await gh<{ object: { sha: string } }>(
    conn.token,
    `/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(conn.baseBranch)}`,
  );
  try {
    await gh(conn.token, `/repos/${GH_REPO}/git/refs`, {
      method: "POST",
      body: { ref: `refs/heads/${baseBranchName}`, sha: ref.object.sha },
    });
    return baseBranchName;
  } catch (e) {
    if (!(e instanceof GithubError) || e.status !== 422) throw e;
    const suffix = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
    const branch = `${baseBranchName}-${suffix}`;
    await gh(conn.token, `/repos/${GH_REPO}/git/refs`, {
      method: "POST",
      body: { ref: `refs/heads/${branch}`, sha: ref.object.sha },
    });
    return branch;
  }
}

/** Fetch one repo file's raw text + blob SHA from a branch (default: base). */
export async function fetchRepoFile(
  conn: GithubConnection,
  path: string,
  ref?: string,
): Promise<{ raw: string; sha: string }> {
  const file = await gh<ContentsFile>(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref ?? conn.baseBranch)}`,
  );
  return { raw: decodeBase64Utf8(file.content), sha: file.sha };
}

export interface NoteSnapshot {
  raw: string;
  /** Base-branch version at snapshot time (the merge ancestor). */
  mainRaw: string;
  /** Blob SHA of the note file the snapshot text came from. */
  blobSha: string;
  /** Head commit SHA of the base branch when the snapshot was taken. */
  baseCommitSha: string;
  /** Blob SHA of the note file on the base branch at snapshot time. */
  mainBlobSha: string;
  /**
   * When an update PR for this note is already open, the snapshot is
   * that PR's version (so a follow-up edit builds on it, Phase 3) and
   * these name its branch; otherwise null and raw is the base version.
   */
  branch: string | null;
  prNumber: number | null;
  prUrl: string | null;
}

/* ---------- panel pull requests (editor Phase 3) ---------- */

export interface PanelPullRequest {
  number: number;
  url: string;
  branch: string;
  body: string;
  updatedAt: string;
}

export interface PullRequestState {
  number: number;
  url: string;
  state: string;
  merged: boolean;
  mergeable: boolean | null;
  mergeableState: string | null;
  branch: string;
  body: string;
}

/** Branch for a note edit session; follow-ups reuse the open PR's. */
export function panelEditBranch(slug: string, date: string): string {
  return `panel/edit-${slug}-${date}`;
}

function panelBranchPattern(slug: string): RegExp {
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // panel/edit-… is current; panel/update-… is the pre-Phase-3 name,
  // still recognised so an older open PR is reused, not duplicated.
  return new RegExp(`^panel/(?:edit|update)-${escaped}-\\d{4}-\\d{2}-\\d{2}`);
}

export interface RawPull {
  number: number;
  html_url: string;
  body?: string | null;
  updated_at?: string;
  head?: { ref?: string; repo?: { full_name?: string } | null } | null;
}

/**
 * Open panel update PRs for one note, newest first. Matched by branch
 * name, and by the note path in the PR body when present (two notes
 * can share a title slug in different folders).
 */
export async function listOpenPanelPullRequests(
  conn: GithubConnection,
  slug: string,
  repoPath?: string,
): Promise<PanelPullRequest[]> {
  const pattern = panelBranchPattern(slug);
  const found: PanelPullRequest[] = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await gh<RawPull[]>(
      conn.token,
      `/repos/${GH_REPO}/pulls?state=open&per_page=100&page=${page}`,
    );
    for (const pr of batch) {
      const branch = pr.head?.ref ?? "";
      if (!pattern.test(branch)) continue;
      if (pr.head?.repo?.full_name && pr.head.repo.full_name !== GH_REPO)
        continue;
      const body = pr.body ?? "";
      if (repoPath && body && !body.includes(repoPath)) continue;
      found.push({
        number: pr.number,
        url: pr.html_url,
        branch,
        body,
        updatedAt: pr.updated_at ?? "",
      });
    }
    if (batch.length < 100) break;
  }
  return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function fetchPullRequest(
  conn: GithubConnection,
  number: number,
): Promise<PullRequestState> {
  const pr = await gh<{
    number: number;
    html_url: string;
    state: string;
    merged?: boolean;
    mergeable?: boolean | null;
    mergeable_state?: string | null;
    body?: string | null;
    head?: { ref?: string } | null;
  }>(conn.token, `/repos/${GH_REPO}/pulls/${number}`);
  return {
    number: pr.number,
    url: pr.html_url,
    state: pr.state,
    merged: pr.merged === true,
    mergeable: pr.mergeable ?? null,
    mergeableState: pr.mergeable_state ?? null,
    branch: pr.head?.ref ?? "",
    body: pr.body ?? "",
  };
}

/** Head commit SHA of a branch, or null when the branch does not exist. */
export async function fetchBranchHead(
  conn: GithubConnection,
  branch: string,
): Promise<string | null> {
  try {
    const ref = await gh<{ object: { sha: string } }>(
      conn.token,
      `/repos/${GH_REPO}/git/ref/heads/${branch
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`,
    );
    return ref.object.sha;
  } catch (e) {
    if (e instanceof GithubError && e.status === 404) return null;
    throw e;
  }
}

/**
 * Open-for-edit snapshot (editor Phase 1, branch-aware in Phase 3):
 * the note plus the SHAs a draft records as its base. When an update
 * PR for the note is already open, the snapshot is the PR branch's
 * version so follow-up edits build on it and save back to the same
 * PR; the base-branch blob SHA is still recorded so a change to the
 * note on the base branch stops the save instead of overwriting it.
 * Read-only. PR discovery failing never blocks editing the base
 * version — the save path re-checks and stops there if needed.
 */
export async function fetchNoteSnapshot(
  conn: GithubConnection,
  path: string,
  slug?: string,
): Promise<NoteSnapshot> {
  const [file, ref] = await Promise.all([
    fetchRepoFile(conn, path),
    gh<{ object: { sha: string } }>(
      conn.token,
      `/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(conn.baseBranch)}`,
    ),
  ]);
  const base: NoteSnapshot = {
    raw: file.raw,
    mainRaw: file.raw,
    blobSha: file.sha,
    baseCommitSha: ref.object.sha,
    mainBlobSha: file.sha,
    branch: null,
    prNumber: null,
    prUrl: null,
  };
  if (!slug) return base;
  let open: PanelPullRequest[] = [];
  try {
    open = await listOpenPanelPullRequests(conn, slug, path);
  } catch {
    return base;
  }
  const pr = open[0];
  if (!pr) return base;
  const branchFile = await fetchRepoFile(conn, path, pr.branch);
  return {
    ...base,
    raw: branchFile.raw,
    blobSha: branchFile.sha,
    branch: pr.branch,
    prNumber: pr.number,
    prUrl: pr.url,
  };
}

/**
 * Done: branch panel/review-<slug>-<date> from the base branch, update the
 * note's frontmatter via the Contents API, then open a pull request.
 */
export async function createReviewPullRequest(
  conn: GithubConnection,
  note: { title: string; slug: string; repoPath: string },
  evidenceLastChecked: string,
  reviewDue: string,
): Promise<CreatedLink> {
  const branch = await createPanelBranch(
    conn,
    `panel/review-${slugify(note.title) || note.slug}-${evidenceLastChecked}`,
  );

  const file = await gh<ContentsFile>(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}?ref=${encodeURIComponent(branch)}`,
  );
  const raw = decodeBase64Utf8(file.content);
  const updated = updateReviewFrontmatter(raw, evidenceLastChecked, reviewDue);
  await gh(conn.token, `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}`, {
    method: "PUT",
    body: {
      message: `Review ${note.title}: evidence checked ${evidenceLastChecked}, review due ${reviewDue}`,
      content: encodeBase64Utf8(updated),
      sha: file.sha,
      branch,
    },
  });

  const pr = await gh<{ number: number; html_url: string }>(
    conn.token,
    `/repos/${GH_REPO}/pulls`,
    {
      method: "POST",
      body: {
        title: `Review: ${note.title} — evidence checked ${evidenceLastChecked}`,
        head: branch,
        base: conn.baseBranch,
        body: [
          `Reviewed in the Clinical Notes panel on ${evidenceLastChecked}.`,
          "",
          `- Note: \`${note.repoPath}\``,
          `- \`evidence_last_checked\` → ${evidenceLastChecked}`,
          `- \`review_due\` → ${reviewDue}`,
          "",
          "Frontmatter only; clinical content unchanged. Merge to apply.",
        ].join("\n"),
      },
    },
  );
  return { number: pr.number, url: pr.html_url };
}

export async function createCitePullRequest(
  conn: GithubConnection,
  note: { title: string; slug: string; repoPath: string },
  reference: string | string[],
  citationTitle: string,
): Promise<CreatedLink & { alreadyPresent?: boolean; added?: number; skipped?: number }> {
  // Read current file first: duplicate check before creating a branch.
  const current = await gh<ContentsFile>(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}?ref=${encodeURIComponent(conn.baseBranch)}`,
  );
  const raw = decodeBase64Utf8(current.content);
  const references = Array.isArray(reference) ? reference : [reference];
  const { text: updated, added, skipped } = appendReferencesToNote(raw, references);
  if (added === 0)
    return { number: 0, url: "", alreadyPresent: true, added: 0, skipped };

  const date = todayLocal();
  const branch = await createPanelBranch(
    conn,
    `panel/cite-${slugify(note.title) || note.slug}-${date}`,
  );
  const file = await gh<ContentsFile>(
    conn.token,
    `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}?ref=${encodeURIComponent(branch)}`,
  );
  await gh(conn.token, `/repos/${GH_REPO}/contents/${encodePath(note.repoPath)}`, {
    method: "PUT",
    body: {
      message: `Cite in ${note.title}: ${citationTitle.slice(0, 120)}`,
      content: encodeBase64Utf8(updated),
      sha: file.sha,
      branch,
    },
  });
  const pr = await gh<{ number: number; html_url: string }>(
    conn.token,
    `/repos/${GH_REPO}/pulls`,
    {
      method: "POST",
      body: {
        title: `Cite: ${note.title} — ${citationTitle.slice(0, 100)}`,
        head: branch,
        base: conn.baseBranch,
        body: [
          `Reference added from the Clinical Notes Evidence search on ${date}.`,
          "",
          `- Note: \`${note.repoPath}\``,
          "",
          references.join("\n"),
          ...(skipped > 0
            ? ["", `${skipped} reference(s) already in the note were skipped.`]
            : []),
          "",
          "Merge to apply; edit or close if not wanted.",
        ].join("\n"),
      },
    },
  );
  return { number: pr.number, url: pr.html_url, added, skipped };
}
