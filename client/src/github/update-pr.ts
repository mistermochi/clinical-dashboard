// Review-loop update PR: safe atomic commit and conflict handling (split from github.ts).

import { diffLines } from "diff";
import { applyFrontmatterOverrides, type FrontmatterOverrides, type MergeContext } from "../features/editor/merge";
import { GH_REPO, slugify, type CreatedLink, type GithubConnection } from "./base";
import { GithubError } from "./errors";
import { PRACTICE_LOG_PATH, appendPracticeChange, buildUpdatedNote, appendReferencesToNote, mergeEvidenceSources, parseFrontmatter, type BuiltNoteUpdate, type FrontmatterChange } from "./frontmatter";
import { fetchBranchHead, fetchPullRequest, fetchRepoFile, listOpenPanelPullRequests, panelEditBranch, type RawPull } from "./panel-prs";
import { encodeBase64Utf8, gh } from "./transport";

/* ---------- review-loop update PR: safe atomic commit (Phase 3) ---------- */

/**
 * A named stop: nothing was submitted and the caller's draft/queue row
 * must be kept. Raised when saving would silently overwrite someone
 * else's version and no safe merge can be offered.
 */
export class UpdateConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpdateConflictError";
  }
}

/**
 * The note changed underneath the edit (Phase 4): nothing was
 * submitted, the draft/queue row is kept, and the caller shows the
 * three-way merge in `merge` — clean merges and conflict choices are
 * reviewed before the normal atomic commit runs again.
 */
export class UpdateMergeNeededError extends UpdateConflictError {
  readonly merge: MergeContext;
  constructor(message: string, merge: MergeContext) {
    super(message);
    this.name = "UpdateMergeNeededError";
    this.merge = merge;
  }
}

/** The branch moved between the pre-commit check and the ref update. */
export class RefRejectedError extends Error {}

export interface UpdateSnapshotBase {
  /** Base-branch head when editing opened. */
  baseCommitSha?: string | null;
  /** Blob SHA of the version editing started from (base or PR branch). */
  blobSha?: string | null;
  /** Blob SHA of the note on the base branch when editing opened. */
  mainBlobSha?: string | null;
  /** PR branch the snapshot came from, when editing an open PR. */
  branch?: string | null;
}

export interface UpdatePullRequestInput {
  note: { title: string; slug: string; repoPath: string };
  outcome: "updated" | "no-change";
  /** Edited body (frontmatter stripped); null keeps the current body. */
  editedBody: string | null;
  /** Body the edit started from; a mismatch on submit needs a merge. */
  baseBody: string | null;
  /** Full snapshot text editing started from (merge base), when known. */
  baseRaw?: string | null;
  /** Base-branch text when editing opened (merge ancestor for PR edits). */
  ancestorRaw?: string | null;
  /** Merged property values that must survive the rebuild exactly. */
  frontmatterOverrides?: FrontmatterOverrides | null;
  /** This save is a reviewed three-way merge with a newer version. */
  combinedWithNewer?: boolean;
  /** Exact reviewed note text (malformed-frontmatter merge): commit
   *  this verbatim instead of rebuilding body + properties. */
  exactNoteText?: string | null;
  /** Snapshot the edit started from, for the pre-commit check. */
  baseSnapshot?: UpdateSnapshotBase | null;
  references: string[];
  /** Cited source labels merged into evidence_sources. */
  evidenceSourceAdditions: string[];
  practiceChange: string;
  checkedDate: string;
  reviewDue: string;
  /** Only a Review outcome bumps evidence_last_checked / review_due.
   *  Plain edits and captures pass false: the existing dates (or an
   *  explicit Properties-form override) stand. Default true for the
   *  review-loop callers that predate the flag. */
  bumpReviewDates?: boolean;
  volatility: string;
  depth: string;
  specialty: string;
  setActive: boolean;
  /**
   * New image files to land in the same commit as the note (Phase 5
   * fills this from the picker; the slot is wired now so images can
   * never arrive in a separate commit from the note referencing them).
   */
  pendingImages?: { path: string; contentBase64: string }[];
}

export interface UpdatePullRequestResult extends CreatedLink {
  branch: string;
  addedRefs: number;
  skippedRefs: number;
  logUpdated: boolean;
  logError: string | null;
  frontmatterChanges: FrontmatterChange[];
  /** The commit landed on an already-open PR instead of opening one. */
  reusedPr: boolean;
  /** The base branch moved while editing, but this note had not. */
  baseMoved: boolean;
  /** GitHub's merge check after saving; null when still computing. */
  mergeable: boolean | null;
  mergeableState: string | null;
  commitSha: string;
  /** Everything was already in the open PR; no new commit was made. */
  alreadyInPr: boolean;
}

/**
 * The exact note text this update proposes on a given base version:
 * edited body, references, frontmatter choices, then any merged
 * property overrides. Shared by the commit path and the merge's
 * "mine" side, so what is merged is what would have been committed.
 */
export function buildProposedNote(
  raw: string,
  input: UpdatePullRequestInput,
): BuiltNoteUpdate {
  if (input.exactNoteText != null) {
    return {
      text: input.exactNoteText,
      addedRefs: 0,
      skippedRefs: 0,
      frontmatterChanges: [],
    };
  }
  const parsed = parseFrontmatter(raw);
  const built = buildUpdatedNote(raw, {
    editedBody: input.outcome === "updated" ? input.editedBody : null,
    references: input.outcome === "updated" ? input.references : [],
    frontmatter: {
      id: parsed.fields.id || slugify(input.note.title) || input.note.slug,
      specialty: parsed.fields.specialty || input.specialty || undefined,
      depth: input.depth || undefined,
      volatility: input.volatility || undefined,
      status: input.setActive ? "active" : null,
      evidenceSources: mergeEvidenceSources(
        parsed.lists.evidence_sources ?? [],
        input.outcome === "updated" ? input.evidenceSourceAdditions : [],
      ),
      evidenceLastChecked:
        input.bumpReviewDates === false ? undefined : input.checkedDate,
      reviewDue: input.bumpReviewDates === false ? undefined : input.reviewDue,
    },
  });
  if (!input.frontmatterOverrides) return built;
  return {
    ...built,
    text: applyFrontmatterOverrides(built.text, input.frontmatterOverrides),
  };
}

function lineChangeCounts(
  before: string,
  after: string,
): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const change of diffLines(before, after)) {
    if (!change.added && !change.removed) continue;
    const lines = change.value.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    if (change.added) added += lines.length;
    else removed += lines.length;
  }
  return { added, removed };
}

/**
 * One atomic commit via the Git Data API: blobs → tree (based on the
 * parent commit's tree) → commit → ref. A new branch is created
 * pointing at the finished commit, an existing branch is advanced
 * with force:false — never the base branch, never a force push, and
 * a failure part-way leaves no half-written files behind.
 * Entries may add content, reuse an existing blob SHA (rename/move/
 * duplicate), or delete a path (sha: null, no content).
 */
export interface AtomicTreeEntry {
  path: string;
  sha?: string | null;
  contentBase64?: string;
}

export async function atomicCommitEntries(
  conn: GithubConnection,
  opts: {
    branch: string;
    branchExists: boolean;
    parentSha: string;
    entries: AtomicTreeEntry[];
    message: string;
  },
): Promise<string> {
  if (opts.branch === conn.baseBranch)
    throw new Error("Refusing to commit directly to the base branch.");
  const blobs = await Promise.all(
    opts.entries.map((entry) =>
      entry.contentBase64 !== undefined
        ? gh<{ sha: string }>(conn.token, `/repos/${GH_REPO}/git/blobs`, {
            method: "POST",
            body: { content: entry.contentBase64, encoding: "base64" },
          })
        : Promise.resolve(null),
    ),
  );
  const parent = await gh<{ sha: string; tree: { sha: string } }>(
    conn.token,
    `/repos/${GH_REPO}/git/commits/${opts.parentSha}`,
  );
  const tree = await gh<{ sha: string }>(
    conn.token,
    `/repos/${GH_REPO}/git/trees`,
    {
      method: "POST",
      body: {
        base_tree: parent.tree.sha,
        tree: opts.entries.map((entry, i) => ({
          path: entry.path,
          mode: "100644",
          type: "blob",
          sha:
            entry.contentBase64 !== undefined
              ? (blobs[i]?.sha ?? null)
              : (entry.sha ?? null),
        })),
      },
    },
  );
  const commit = await gh<{ sha: string }>(
    conn.token,
    `/repos/${GH_REPO}/git/commits`,
    {
      method: "POST",
      body: {
        message: opts.message,
        tree: tree.sha,
        parents: [opts.parentSha],
      },
    },
  );
  try {
    if (opts.branchExists) {
      await gh(
        conn.token,
        `/repos/${GH_REPO}/git/refs/heads/${opts.branch
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`,
        { method: "PATCH", body: { sha: commit.sha, force: false } },
      );
    } else {
      await gh(conn.token, `/repos/${GH_REPO}/git/refs`, {
        method: "POST",
        body: { ref: `refs/heads/${opts.branch}`, sha: commit.sha },
      });
    }
  } catch (e) {
    if (e instanceof GithubError && (e.status === 422 || e.status === 409))
      throw new RefRejectedError(e.message);
    throw e;
  }
  return commit.sha;
}

async function atomicCommit(
  conn: GithubConnection,
  opts: {
    branch: string;
    branchExists: boolean;
    parentSha: string;
    files: { path: string; contentBase64: string }[];
    message: string;
  },
): Promise<string> {
  return atomicCommitEntries(conn, {
    branch: opts.branch,
    branchExists: opts.branchExists,
    parentSha: opts.parentSha,
    entries: opts.files.map((f) => ({
      path: f.path,
      contentBase64: f.contentBase64,
    })),
    message: opts.message,
  });
}

/** Poll GitHub's merge check briefly; it computes asynchronously. */
async function pollMergeable(
  conn: GithubConnection,
  prNumber: number,
): Promise<{ mergeable: boolean | null; mergeableState: string | null }> {
  let last: { mergeable: boolean | null; mergeableState: string | null } = {
    mergeable: null,
    mergeableState: null,
  };
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const pr = await fetchPullRequest(conn, prNumber);
      last = { mergeable: pr.mergeable, mergeableState: pr.mergeableState };
    } catch {
      return last; // the PR is confirmed; a failed check never undoes it
    }
    if (last.mergeable !== null) return last;
    if (attempt < 3)
      await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return last;
}

interface UpdateAttemptContext {
  input: UpdatePullRequestInput;
  slugPart: string;
}

async function attemptUpdatePullRequest(
  conn: GithubConnection,
  { input, slugPart }: UpdateAttemptContext,
): Promise<UpdatePullRequestResult> {
  const { note } = input;
  const snapshot = input.baseSnapshot ?? null;

  /* Pre-commit check: current base head + note, and any open PR. */
  const [mainRef, mainFile, openPrs] = await Promise.all([
    gh<{ object: { sha: string } }>(
      conn.token,
      `/repos/${GH_REPO}/git/ref/heads/${encodeURIComponent(conn.baseBranch)}`,
    ),
    fetchRepoFile(conn, note.repoPath),
    listOpenPanelPullRequests(conn, slugPart, note.repoPath),
  ]);
  const mainSha = mainRef.object.sha;
  const baseMoved = Boolean(
    snapshot?.baseCommitSha && snapshot.baseCommitSha !== mainSha,
  );
  const expectedMainBlob =
    snapshot?.mainBlobSha ?? (snapshot?.branch ? null : snapshot?.blobSha);
  const editingBranch = Boolean(snapshot?.branch);
  let mainChanged = Boolean(
    expectedMainBlob && expectedMainBlob !== mainFile.sha,
  );
  if (
    !expectedMainBlob &&
    !editingBranch &&
    input.baseBody != null &&
    parseFrontmatter(mainFile.raw).body.trim() !== input.baseBody.trim()
  )
    mainChanged = true;
  if (
    !expectedMainBlob &&
    editingBranch &&
    input.ancestorRaw != null &&
    parseFrontmatter(mainFile.raw).body.trim() !==
      parseFrontmatter(input.ancestorRaw).body.trim()
  )
    mainChanged = true;

  /* Branch: reuse the open PR's, else panel/edit-<slug>-<date>. */
  const existingPr = openPrs[0] ?? null;
  let branch: string;
  let branchExists: boolean;
  let parentSha: string;
  if (existingPr) {
    branch = existingPr.branch;
    branchExists = true;
    const head = await fetchBranchHead(conn, branch);
    if (!head)
      throw new UpdateConflictError(
        `Stopped — the branch for open PR #${existingPr.number} no longer exists on GitHub, so nothing was submitted and your draft is kept. Close that PR on GitHub, then save again to open a fresh one.`,
      );
    parentSha = head;
  } else {
    const candidate = panelEditBranch(slugPart, input.checkedDate);
    const candidateHead = await fetchBranchHead(conn, candidate);
    if (candidateHead === null) {
      branch = candidate;
      branchExists = false;
      parentSha = mainSha;
    } else {
      // A same-day branch with no open PR: either an earlier save
      // committed but its PR creation failed (reuse it — the retry
      // below only commits what differs), or its PR was merged/closed
      // (never resurrect it; start a fresh timed branch).
      const owner = GH_REPO.split("/")[0] ?? "";
      const branchPrs = await gh<RawPull[]>(
        conn.token,
        `/repos/${GH_REPO}/pulls?state=all&per_page=10&head=${encodeURIComponent(`${owner}:${candidate}`)}`,
      );
      if (branchPrs.length > 0) {
        const suffix = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
        branch = `${candidate}-${suffix}`;
        branchExists = false;
        parentSha = mainSha;
      } else {
        branch = candidate;
        branchExists = true;
        parentSha = candidateHead;
      }
    }
  }

  /* The version being saved over: the PR branch's when reusing (its
     frontmatter/references/log line are already there), otherwise
     the current base version. */
  let buildBaseRaw = mainFile.raw;
  let branchNoteRaw: string | null = null;
  let branchFileSha: string | null = null;
  let branchChanged = false;
  if (branchExists) {
    const branchFile = await fetchRepoFile(conn, note.repoPath, branch);
    branchNoteRaw = branchFile.raw;
    branchFileSha = branchFile.sha;
    buildBaseRaw = branchFile.raw;
    if (snapshot?.branch === branch && snapshot.blobSha) {
      branchChanged = snapshot.blobSha !== branchFile.sha;
    } else if (
      input.baseBody != null &&
      parseFrontmatter(branchFile.raw).body.trim() !== input.baseBody.trim()
    ) {
      // An open PR / earlier save whose changes are not in the
      // version edited. A body edit must merge with it; a
      // references/frontmatter-only update builds on it directly,
      // preserving its body exactly, so no merge is needed.
      branchChanged = input.editedBody != null;
    }
  }

  /* Phase 4: the file changed since the snapshot — offer the
     three-way merge instead of stopping. Nothing is submitted and
     the draft/queue row is kept until the merged result is reviewed
     and saved through this same path. */
  if (mainChanged || branchChanged) {
    const baseBody =
      input.baseBody ??
      (input.baseRaw
        ? parseFrontmatter(input.baseRaw).body.trim()
        : null);
    if (baseBody === null)
      throw new UpdateConflictError(
        `Stopped — ${note.title} changed on GitHub since you opened the editor, so nothing was submitted and your draft is kept. Reopen the note to see the current version, then re-apply your edit.`,
      );
    if (editingBranch && mainChanged && !input.ancestorRaw)
      throw new UpdateConflictError(
        `Stopped — ${note.title} changed on GitHub since this draft started, and the draft does not record the version it branched from, so combining automatically could drop changes. Nothing was submitted and your draft is kept; copy your edit into the current version to continue.`,
      );
    const bodyOnly = !input.baseRaw;
    const mineBody =
      input.outcome === "updated" && input.editedBody != null
        ? input.editedBody
        : baseBody;
    const mineRaw = bodyOnly
      ? appendReferencesToNote(
          mineBody,
          input.outcome === "updated" ? input.references : [],
        ).text
      : buildProposedNote(input.baseRaw as string, input).text;
    const merge: MergeContext = {
      baseRaw: input.baseRaw ?? baseBody,
      mineRaw,
      mainRaw: bodyOnly
        ? parseFrontmatter(mainFile.raw).body.trim()
        : mainFile.raw,
      branchRaw:
        branchNoteRaw === null
          ? null
          : bodyOnly
            ? parseFrontmatter(branchNoteRaw).body.trim()
            : branchNoteRaw,
      ancestorRaw: input.ancestorRaw
        ? bodyOnly
          ? parseFrontmatter(input.ancestorRaw).body.trim()
          : input.ancestorRaw
        : editingBranch
          ? null
          : (input.baseRaw ?? baseBody),
      bodyOnly,
      editingBranch,
      mainChanged,
      branchChanged,
      branch: branchExists ? branch : null,
      prNumber: existingPr?.number ?? null,
      prUrl: existingPr?.url ?? null,
      snapshot: {
        baseCommitSha: mainSha,
        blobSha: branchFileSha ?? mainFile.sha,
        mainBlobSha: mainFile.sha,
        branch: branchExists ? branch : null,
      },
    };
    throw new UpdateMergeNeededError(
      existingPr && branchChanged && !mainChanged
        ? `Stopped — there is already an open update PR (#${existingPr.number}) for ${note.title} with changes that are not in the version you edited, so nothing was submitted and your draft is kept. Combine the versions to continue.`
        : `Stopped — ${note.title} changed on GitHub since you opened the editor, so nothing was submitted and your draft is kept. Combine the versions to continue.`,
      merge,
    );
  }

  const built = buildProposedNote(buildBaseRaw, input);

  /* Practice log: append to the branch's copy when reusing, so the
     earlier line survives; a fetch failure never blocks the PR. */
  const practiceChange = input.practiceChange.trim();
  let logText: string | null = null;
  let logCurrentRaw: string | null = null;
  let logError: string | null = null;
  let logAlreadyPresent = false;
  if (practiceChange) {
    let log: { raw: string; sha: string } | null = null;
    try {
      log = await fetchRepoFile(
        conn,
        PRACTICE_LOG_PATH,
        branchExists ? branch : undefined,
      );
    } catch (e) {
      if (branchExists && e instanceof GithubError && e.status === 404) {
        try {
          log = await fetchRepoFile(conn, PRACTICE_LOG_PATH);
        } catch (e2) {
          logError =
            e2 instanceof Error
              ? e2.message
              : "Could not fetch the practice log.";
        }
      } else {
        logError =
          e instanceof Error ? e.message : "Could not fetch the practice log.";
      }
    }
    if (log) {
      logCurrentRaw = log.raw;
      const bullet = `- [[${note.title}]]: ${practiceChange}`;
      if (log.raw.includes(bullet)) {
        logAlreadyPresent = true;
      } else {
        logText = appendPracticeChange(
          log.raw,
          input.checkedDate,
          note.title,
          practiceChange,
        );
      }
    }
  }
  const logUpdated = logAlreadyPresent || logText !== null;

  /* One commit with everything that differs. */
  const files: { path: string; contentBase64: string }[] = [];
  if (!branchExists || branchNoteRaw !== built.text)
    files.push({
      path: note.repoPath,
      contentBase64: encodeBase64Utf8(built.text),
    });
  if (logText !== null && logText !== logCurrentRaw)
    files.push({
      path: PRACTICE_LOG_PATH,
      contentBase64: encodeBase64Utf8(logText),
    });
  for (const image of input.pendingImages ?? [])
    files.push({ path: image.path, contentBase64: image.contentBase64 });

  const counts = lineChangeCounts(buildBaseRaw, built.text);
  const summaryLines = [
    `- Note: \`${note.repoPath}\``,
    `- Changes: +${counts.added} −${counts.removed} lines`,
    ...built.frontmatterChanges.map(
      (c) => `- \`${c.key}\`: ${c.from ?? "(added)"} → ${c.to}`,
    ),
    ...(built.addedRefs > 0
      ? ["", `References added (${built.addedRefs}):`, "", ...input.references]
      : []),
    ...(built.skippedRefs > 0
      ? ["", `${built.skippedRefs} reference(s) already in the note were skipped.`]
      : []),
    ...(practiceChange
      ? [
          "",
          `Practice change: ${practiceChange}`,
          logAlreadyPresent
            ? `Already in \`${PRACTICE_LOG_PATH}\` in this PR.`
            : logText !== null
              ? `Appended to \`${PRACTICE_LOG_PATH}\` in this PR.`
              : `Not appended to \`${PRACTICE_LOG_PATH}\` — fetching it failed (${logError ?? "unknown error"}), so the line is recorded here instead.`,
        ]
      : []),
    "",
    `- Based on: ${conn.baseBranch} (${mainSha.slice(0, 7)})`,
    ...(input.combinedWithNewer
      ? [
          `The note changed on GitHub while this was being edited; the versions were combined and reviewed in the panel before saving.`,
        ]
      : []),
    ...(baseMoved
      ? [
          `Other changes landed on ${conn.baseBranch} while this was being edited, but this note itself had not changed, so the update is based on the latest version.`,
        ]
      : []),
  ];

  let commitSha = parentSha;
  if (files.length > 0) {
    commitSha = await atomicCommit(conn, {
      branch,
      branchExists,
      parentSha,
      files,
      message:
        input.bumpReviewDates === false
          ? `Update ${note.title}`
          : input.outcome === "updated"
            ? `Update ${note.title}: evidence checked ${input.checkedDate}, review due ${input.reviewDue}`
            : `Review ${note.title}: no change needed, evidence checked ${input.checkedDate}, review due ${input.reviewDue}`,
    });
  }

  const finish = async (
    pr: { number: number; url: string },
    reusedPr: boolean,
    alreadyInPr: boolean,
  ): Promise<UpdatePullRequestResult> => {
    const merge = await pollMergeable(conn, pr.number);
    return {
      number: pr.number,
      url: pr.url,
      branch,
      addedRefs: built.addedRefs,
      skippedRefs: built.skippedRefs,
      logUpdated,
      logError,
      frontmatterChanges: built.frontmatterChanges,
      reusedPr,
      baseMoved,
      mergeable: merge.mergeable,
      mergeableState: merge.mergeableState,
      commitSha,
      alreadyInPr,
    };
  };

  if (existingPr) {
    if (files.length === 0)
      return finish(existingPr, true, true);
    // Record the follow-up in the PR body; the commit already updated
    // the PR, so a failed body edit never fails the save.
    try {
      await gh(conn.token, `/repos/${GH_REPO}/pulls/${existingPr.number}`, {
        method: "PATCH",
        body: {
          body: [
            existingPr.body.trimEnd(),
            "",
            "---",
            "",
            `Follow-up update on ${input.checkedDate}:`,
            "",
            ...summaryLines,
          ]
            .join("\n")
            .trim(),
        },
      });
    } catch {
      /* PR link is still confirmed below */
    }
    return finish(existingPr, true, false);
  }

  const prBody = [
    input.outcome === "updated"
      ? `Updated in the Clinical Notes panel on ${input.checkedDate}.`
      : `Reviewed in the Clinical Notes panel on ${input.checkedDate} — no change needed.`,
    "",
    ...summaryLines,
    "",
    "Merge to apply; edit or close if not wanted. Nothing was committed to the base branch.",
  ].join("\n");
  try {
    const pr = await gh<{ number: number; html_url: string }>(
      conn.token,
      `/repos/${GH_REPO}/pulls`,
      {
        method: "POST",
        body: {
          title:
            input.bumpReviewDates === false
              ? `Update: ${note.title}`
              : input.outcome === "updated"
                ? `Update: ${note.title} — evidence checked ${input.checkedDate}`
                : `Review: ${note.title} — no change, evidence checked ${input.checkedDate}`,
          head: branch,
          base: conn.baseBranch,
          body: prBody,
        },
      },
    );
    return finish({ number: pr.number, url: pr.html_url }, false, false);
  } catch (e) {
    // Someone opened the PR between the check and now: reuse it.
    if (e instanceof GithubError && e.status === 422) {
      const nowOpen = await listOpenPanelPullRequests(
        conn,
        slugPart,
        note.repoPath,
      ).catch(() => []);
      const raced = nowOpen.find((pr) => pr.branch === branch) ?? nowOpen[0];
      if (raced) return finish(raced, true, false);
    }
    throw e;
  }
}

/**
 * The loop closer (Phase 3 safe commit + Phase 4 merge): pre-commit
 * check against the draft snapshot, then ONE atomic Git Data commit —
 * note, practice-log line and any pending images together — on
 * panel/edit-<slug>-<date>, reusing the same branch and open PR for
 * follow-up edits. The note changing underneath the edit raises
 * UpdateMergeNeededError with the three-way merge context and nothing
 * submitted; the reviewed combined version saves through this same
 * function. A ref rejection re-runs the whole check once, then stops
 * named. Never commits to the base branch, never forces. Offline
 * queue rows sync through this same function, so they get the same
 * checks and the same merge flow.
 */
export async function createUpdatePullRequest(
  conn: GithubConnection,
  input: UpdatePullRequestInput,
): Promise<UpdatePullRequestResult> {
  const slugPart = slugify(input.note.title) || input.note.slug;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await attemptUpdatePullRequest(conn, { input, slugPart });
    } catch (e) {
      if (!(e instanceof RefRejectedError)) throw e;
      if (attempt === 1)
        throw new UpdateConflictError(
          `Stopped — ${input.note.title} changed on GitHub at the same moment you saved, so nothing was submitted and your draft is kept. Reopen the note and save again.`,
        );
      // Loop back through the pre-commit check once with fresh state.
    }
  }
  throw new Error("Could not submit. Try again.");
}
