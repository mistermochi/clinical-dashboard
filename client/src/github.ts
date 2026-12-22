// Direct browser-to-GitHub API integration.
//
// The fine-grained personal access token lives only in this device's
// localStorage and is sent only to api.github.com. It is never sent to this
// app's server, never stored in the app database, and Disconnect clears it.
//
// Implementation split into ./github/* modules (audit 2026-12-19 item 1,
// pure move, behaviour unchanged); this file re-exports the original
// surface so no consumer import changes.

export type { FrontmatterOverrides, MergeContext } from "./features/editor/merge";
export type { VaultAsset } from "./image-resolve";

export { GH_REPO, GH_NOTES_DIR, GH_CLINICAL_DIR, TOKEN_STORAGE_KEY,
  type GhStatus, type GithubConnection, type LiveNote, slugify, todayLocal, addMonths,
  reviewMonthsFor, type CreatedLink
} from "./github/base";

export { normalizeToken, describeToken, tokenFormatProblem } from "./github/token";

export { type GithubErrorKind, GithubError, describeFetchError } from "./github/errors";

export { type RateLimit, getRateLimit } from "./github/transport";

export { parseFrontmatter, type ReviewFrontmatterInput, applyReviewFrontmatter,
  updateReviewFrontmatter, mergeEvidenceSources, type FrontmatterChange,
  type BuiltNoteUpdate, buildUpdatedNote, appendReferenceToNote,
  appendReferencesToNote, PRACTICE_LOG_PATH, appendPracticeChange
} from "./github/frontmatter";

export { verifyToken, type DiagnosticStep, type ProbeStorage, type ProbeEnvironment,
  probeStorage, tokenStorageWarning, testConnection
} from "./github/diagnostics";

export { type VaultEntry, parseVaultPath, type VaultTreeResult, type RepoFile,
  fetchVaultTree, fetchVaultImage, liveNoteFromRaw, fetchVaultNote,
  INDEX_BATCH_MAX_ENTRIES, INDEX_BATCH_MAX_BYTES, INDEX_BATCH_MAX_NOTE_BYTES,
  planIndexBatches, fetchVaultNotesBatch
} from "./github/vault";

export { type InboxKind, INBOX_KINDS, PRIORITY_LABEL, type CaptureDraft,
  type InboxIssue, type IssueComment, specialtyLabel, labelsForCapture, ensureLabels,
  inboxIssueTitle, inboxIssueBody, captureCommentBody, parseLinkedNote,
  displayIssueBody, sortInboxIssues, similarOpenIssues, createIssue, createInboxIssue,
  listInboxIssues, listIssueComments, addIssueComment, closeIssue, reopenIssue,
  addIssueLabels
} from "./github/inbox";

export { fetchRepoFile, type NoteSnapshot, type PanelPullRequest,
  type PullRequestState, panelEditBranch, listOpenPanelPullRequests, fetchPullRequest,
  fetchNoteSnapshot, createReviewPullRequest, createCitePullRequest
} from "./github/panel-prs";

export { UpdateConflictError, UpdateMergeNeededError, type UpdateSnapshotBase,
  type UpdatePullRequestInput, type UpdatePullRequestResult, buildProposedNote,
  type AtomicTreeEntry, createUpdatePullRequest
} from "./github/update-pr";

export { type FilesTreeEntry, type FilesPullRequestResult, panelFilesBranch,
  listOpenFilesPullRequests, createFilesPullRequest
} from "./github/files-pr";
