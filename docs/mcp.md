# LexAMS MCP server

Lets an AI assistant work with a LexAMS workspace over the Model Context Protocol.
It is part of the app: `netlify/functions/mcp.ts`, served at `/api/mcp` (Streamable HTTP, stateless).

## Connect

1. In LexAMS, open **My account → AI assistant access** and create a token. Start with *Read only*.
2. Add the server to the assistant.

Claude Code:

```bash
claude mcp add --transport http lexams https://lexams.netlify.app/api/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "lexams": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://lexams.netlify.app/api/mcp", "--header", "Authorization:${LEXAMS_AUTH}"],
      "env": { "LEXAMS_AUTH": "Bearer YOUR_TOKEN" }
    }
  }
}
```

claude.ai custom connectors need OAuth sign-in, which is not built yet.

## Tools

Read (every token):
`lexams_whoami`, `lexams_workspace_overview`, `lexams_list_activities`, `lexams_get_activity`,
`lexams_list_participants`, `lexams_get_participant`, `lexams_list_registrations`, `lexams_get_attendance`,
`lexams_get_activity_plan`, `lexams_list_surveys`, `lexams_get_survey`, `lexams_list_assessments`,
`lexams_get_assessment`, `lexams_get_analytics` (Pro), `lexams_list_certificates`, `lexams_list_approvals` (admins),
`lexams_list_reports`, `lexams_list_report_templates`, `lexams_get_report`.

Edit (*Read and edit* tokens, never viewers):
`lexams_create_activity`, `lexams_update_activity`, `lexams_add_participant`, `lexams_update_participant`,
`lexams_register_participants`, `lexams_set_registration_status`, `lexams_record_attendance`,
`lexams_save_task`, `lexams_save_session`, `lexams_save_facilitator`, `lexams_save_budget_item`,
`lexams_save_journal_entry`, `lexams_create_survey`, `lexams_create_assessment`, `lexams_create_report`,
`lexams_update_report_section`, `lexams_generate_report_section` (Pro).

Left out on purpose: deleting, sending email, issuing or revoking certificates, deciding approvals,
publishing surveys or assessments, opening registration, and team, billing and settings changes.

## Security

- Tokens are random, stored only as a SHA-256 hash, expire in 30, 90 or 365 days, and can be revoked at any time.
- A token works only on `/api/mcp`, and only for the workspace it was created in. Tokens are managed only from a signed-in browser.
- The member's role is read on every call, so demoting or removing someone takes effect immediately.
- Edits run through the app's own API handlers (`attachTenant` in `_shared/tenant.ts`), so role and plan rules are the same as in the app.
- Check-in PINs, participant passes and share tokens are never returned. Public links are returned only for open registration and active surveys or assessments.
- 120 requests a minute per token. Every edit is written to `audit_log` as `mcp.<tool>`.
- Disabled on deploy previews.

## Deploy

Migration `017_api_access_tokens.sql` runs with the normal production build. No new environment variables.
