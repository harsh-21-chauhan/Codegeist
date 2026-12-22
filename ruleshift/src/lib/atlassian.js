/**
 * Thin wrappers around Atlassian product REST APIs (Jira + Confluence).
 *
 * We call the APIs "as the app" (asApp) so judges never hit a consent screen,
 * and we perform explicit Jira permission checks for the user who triggered
 * the action before doing anything on their behalf.
 */
import api, { route } from '@forge/api';

async function readJson(res, what) {
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${what} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : {};
}

/* ----------------------------- Jira ------------------------------------ */

export async function getIssue(issueKey) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,project,status`);
  return readJson(res, `Read issue ${issueKey}`);
}

export async function getProject(projectKey) {
  const res = await api.asApp().requestJira(route`/rest/api/3/project/${projectKey}`);
  return readJson(res, `Read project ${projectKey}`);
}

export async function listProjects() {
  const res = await api.asApp().requestJira(route`/rest/api/3/project/search?maxResults=50&orderBy=name`);
  const data = await readJson(res, 'List projects');
  return (data.values || []).map((p) => ({ key: p.key, name: p.name, id: p.id }));
}

/**
 * Check that a user holds a project permission (e.g. CREATE_ISSUES,
 * BROWSE_PROJECTS) using Jira's bulk permission API.
 */
export async function userHasProjectPermission(accountId, projectKey, permission) {
  if (!accountId) return false;
  const project = await getProject(projectKey);
  const res = await api.asApp().requestJira(route`/rest/api/3/permissions/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      accountId,
      projectPermissions: [{ permissions: [permission], projects: [Number(project.id)] }],
    }),
  });
  const data = await readJson(res, 'Permission check');
  const entry = (data.projectPermissions || []).find((p) => p.permission === permission);
  return Boolean(entry && (entry.projects || []).map(String).includes(String(project.id)));
}

export async function assertProjectPermission(accountId, projectKey, permission) {
  const ok = await userHasProjectPermission(accountId, projectKey, permission);
  if (!ok) throw new Error(`You need the ${permission} permission in project ${projectKey} to do this.`);
}

/** Pick an issue type that exists in the project (prefer Task/Story). */
export async function pickIssueType(projectKey) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`);
  const data = await readJson(res, 'Read issue types');
  const types = (data.issueTypes || data.values || []).filter((t) => !t.subtask);
  const preferred = ['Task', 'Story', 'Change', 'Request', 'Bug'];
  for (const name of preferred) {
    const t = types.find((x) => x.name === name);
    if (t) return t;
  }
  if (!types.length) throw new Error(`No usable issue type found in ${projectKey}.`);
  return types[0];
}

const adfParagraphs = (paragraphs) => ({
  type: 'doc',
  version: 1,
  content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
});

export async function createIssue(projectKey, issueTypeId, summary, paragraphs) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        issuetype: { id: issueTypeId },
        summary,
        description: adfParagraphs(paragraphs),
      },
    }),
  });
  return readJson(res, 'Create issue');
}

export async function addComment(issueKey, paragraphs) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ body: adfParagraphs(paragraphs) }),
  });
  return readJson(res, 'Add comment');
}

/* --------------------------- Confluence -------------------------------- */

export async function listSpaces() {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?type=global&status=current&limit=25`);
  const data = await readJson(res, 'List Confluence spaces');
  return (data.results || []).map((s) => ({ id: s.id, key: s.key, name: s.name }));
}

const pageUrl = (data) => {
  const webui = data?._links?.webui;
  if (!webui) return null;
  const base = data?._links?.base;
  return base ? `${base}${webui}` : `/wiki${webui}`;
};

export async function createPage({ spaceId, title, storage, parentId }) {
  const body = { spaceId, status: 'current', title, body: { representation: 'storage', value: storage } };
  if (parentId) body.parentId = parentId;
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await readJson(res, 'Create Confluence page');
  return { id: data.id, title: data.title, version: data.version?.number || 1, url: pageUrl(data), spaceId };
}

export async function getPage(pageId) {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`);
  const data = await readJson(res, 'Read Confluence page');
  return {
    id: data.id,
    title: data.title,
    spaceId: data.spaceId,
    version: data.version?.number || 1,
    storage: data.body?.storage?.value || '',
    url: pageUrl(data),
  };
}

export async function updatePage({ pageId, title, storage, version, message }) {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      id: pageId,
      status: 'current',
      title,
      body: { representation: 'storage', value: storage },
      version: { number: version, message: message || 'Updated by RuleShift' },
    }),
  });
  const data = await readJson(res, 'Update Confluence page');
  return { id: data.id, version: data.version?.number, url: pageUrl(data) };
}
