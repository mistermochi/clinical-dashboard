import { renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";
import type { GithubConnection } from "../../github/base";
import { SecretKeyField } from "../../ui/secret-key-field";
import { GithubPanel } from "./github-panel";
import { SettingsSidebarNav } from "./settings-nav";

const conn = {
  token: "github_pat_abc",
  repoFullName: "owner/vault",
  baseBranch: "main",
  login: "me",
} as GithubConnection;

describe("SecretKeyField", () => {
  test("shows Not set without clear button when empty", () => {
    const html = renderToString(
      <SecretKeyField
        label="API key"
        value=""
        onChange={() => {}}
        onClear={() => {}}
      />,
    );
    expect(html).toContain("Not set");
    expect(html).toContain('aria-label="Show API key"');
    expect(html).not.toContain("Clear");
  });

  test("shows Configured and inline Clear button when set", () => {
    const html = renderToString(
      <SecretKeyField
        label="API key"
        value="sk-123"
        onChange={() => {}}
        onClear={() => {}}
      />,
    );
    expect(html).toContain("Configured");
    expect(html).toContain("Clear");
  });
});

describe("SettingsSidebarNav", () => {
  test("shows real section statuses and active aria-current", () => {
    const html = renderToString(
      <SettingsSidebarNav
        active="copilot"
        connected
        copilotConfigured
        onSelect={() => {}}
      />,
    );
    expect(html).toContain("Connected");
    expect(html).toContain("Configured");
    expect(html).toContain("Template ready");
    expect(html).toContain('aria-current="page"');
  });
});

describe("GithubPanel (Settings)", () => {
  test("disconnected state puts token field and Connect button first with collapsible guide", () => {
    const html = renderToString(
      <GithubPanel
        status="disconnected"
        connection={null}
        liveCount={null}
        indexedCount={0}
        liveLoadedAt={null}
        error={null}
        onConnect={async () => false}
        onDisconnect={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(html).toContain("Fine-grained personal access token");
    expect(html).toContain("Connect");
    expect(html).toContain("How to create a fine-grained token");
    expect(html.indexOf("Fine-grained personal access token")).toBeLessThan(
      html.indexOf("How to create a fine-grained token"),
    );
  });

  test("connected state renders summary card and clean action hierarchy", () => {
    const html = renderToString(
      <GithubPanel
        status="connected"
        connection={conn}
        liveCount={42}
        indexedCount={40}
        liveLoadedAt={new Date("2026-12-22T00:00:00Z")}
        error={null}
        onConnect={async () => true}
        onDisconnect={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(html).toContain("owner/vault");
    expect(html).toContain("40/42 indexed");
    expect(html).toContain("Reload index");
    expect(html).toContain("Test connection");
    expect(html).toContain("Disconnect");
  });

  test("shortcut section renders wrapped template code block and copy button", () => {
    const html = renderToString(
      <GithubPanel
        status="disconnected"
        connection={null}
        liveCount={null}
        indexedCount={0}
        liveLoadedAt={null}
        error={null}
        onConnect={async () => false}
        onDisconnect={() => {}}
        onRefresh={() => {}}
        section="shortcut"
      />,
    );
    expect(html).toContain("Shortcut URL template");
    expect(html).toContain("Copy template");
    expect(html).toContain("<pre");
  });
});
