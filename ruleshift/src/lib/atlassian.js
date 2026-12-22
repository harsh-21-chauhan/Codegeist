/**
 * Thin wrappers around Atlassian product REST APIs (Jira + Confluence).
 *
 * Interactive user actions run asUser() first (respecting native Jira and
 * Confluence permissions and recording the real user as author/reporter),
 * with safe asApp() fallbacks for background Rovo/MCP reads.
 */
import api, { route } from '@forge/api';

async function readJson(res, what) {
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`${what} failed (${res.status}): ${text.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : {};
}

async function requestJiraPreferUser(routeUrl, init) {
  try {
    const res = await api.asUser().requestJira(routeUrl, init);
    if (res.status !== 401 && res.status !== 403) return res;
  } catch (e) {
    if (e?.name === 'NEEDS_AUTHENTICATION_ERR') throw e;
  }
  return api.asApp().requestJira(routeUrl, init);
}

async function requestConfluencePreferUser(routeUrl, init) {
  try {
    const res = await api.asUser().requestConfluence(routeUrl, init);
    if (res.status !== 401 && res.status !== 403) return res;
  } catch (e) {
    if (e?.name === 'NEEDS_AUTHENTICATION_ERR') throw e;
  }
  return api.asApp().requestConfluence(routeUrl, init);
}

/* ----------------------------- Jira ------------------------------------ */

export async function getIssue(issueKey) {
  const res = await requestJiraPreferUser(route`/rest/api/3/issue/${issueKey}?fields=summary,project,status`);
  return readJson(res, `Read issue ${issueKey}`);
}

export async function getProject(projectKey) {
  const res = await requestJiraPreferUser(route`/rest/api/3/project/${projectKey}`);
  return readJson(res, `Read project ${projectKey}`);
}

export async function listProjects() {
  const res = await requestJiraPreferUser(route`/rest/api/3/project/search?maxResults=50&orderBy=name`);
  const data = await readJson(res, 'List projects');
  const rank = { software: 0, business: 1, product_discovery: 2, service_desk: 3 };
  return (data.values || [])
    .slice()
    .sort((a, b) => (rank[a.projectTypeKey] ?? 9) - (rank[b.projectTypeKey] ?? 9))
    .map((p) => ({
      key: p.key,
      name: p.name,
      id: p.id,
      projectTypeKey: p.projectTypeKey,
    }));
}

/**
 * Check that the invoking user holds a project permission (e.g. CREATE_ISSUES,
 * EDIT_ISSUES) using /rest/api/3/mypermissions (works for any Jira user, unlike
 * /rest/api/3/permissions/check which is restricted to Jira admins & Connect).
 */
export async function userHasProjectPermission(accountId, projectKey, permission) {
  if (!accountId) return false;
  const res = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${permission}`,
    { headers: { Accept: 'application/json' } },
  );
  const data = await readJson(res, 'Permission check');
  return Boolean(data?.permissions?.[permission]?.havePermission);
}

export async function assertProjectPermission(accountId, projectKey, permission) {
  const ok = await userHasProjectPermission(accountId, projectKey, permission);
  if (!ok) throw new Error(`You need the ${permission} permission in project ${projectKey} to do this.`);
}

/** Return non-subtask issue types ordered by best fit for change requests. */
export async function listCandidateIssueTypes(projectKey) {
  const res = await requestJiraPreferUser(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`);
  const data = await readJson(res, 'Read issue types');
  const types = (data.issueTypes || data.values || []).filter((t) => !t.subtask);
  if (!types.length) throw new Error(`No usable issue type found in ${projectKey}.`);
  const preferred = ['Task', 'Story', 'Change', 'General request', 'Request', 'Submit a request or incident', 'Bug'];
  const score = (name) => {
    const idx = preferred.findIndex((p) => p.toLowerCase() === String(name).toLowerCase());
    return idx === -1 ? 99 : idx;
  };
  return types.slice().sort((a, b) => score(a.name) - score(b.name));
}

export async function pickIssueType(projectKey) {
  const types = await listCandidateIssueTypes(projectKey);
  return types[0];
}

const adfParagraphs = (paragraphs) => ({
  type: 'doc',
  version: 1,
  content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
});

export async function createIssue(projectKey, issueTypeId, summary, paragraphs) {
  const res = await requestJiraPreferUser(route`/rest/api/3/issue`, {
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

/**
 * Try creating an issue across candidate issue types in case the first type
 * in a JSM or customized project has mandatory custom fields.
 */
export async function createIssueWithFallback(projectKey, candidateTypes, summary, paragraphs) {
  let lastErr = null;
  for (const t of candidateTypes) {
    try {
      const created = await createIssue(projectKey, t.id, summary, paragraphs);
      return { issue: created, issueType: t };
    } catch (e) {
      lastErr = e;
      if (e?.status && e.status !== 400) throw e;
    }
  }
  throw lastErr || new Error(`Could not create work item in ${projectKey}.`);
}

export async function addComment(issueKey, paragraphs) {
  const res = await requestJiraPreferUser(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ body: adfParagraphs(paragraphs) }),
  });
  return readJson(res, 'Add comment');
}

/* --------------------------- Confluence -------------------------------- */

export async function listSpaces() {
  const res = await requestConfluencePreferUser(route`/wiki/api/v2/spaces?type=global&status=current&limit=25`);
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
  const res = await requestConfluencePreferUser(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await readJson(res, 'Create Confluence page');
  return { id: data.id, title: data.title, version: data.version?.number || 1, url: pageUrl(data), spaceId };
}

export async function getPage(pageId) {
  const res = await requestConfluencePreferUser(route`/wiki/api/v2/pages/${pageId}?body-format=storage`);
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
  const res = await requestConfluencePreferUser(route`/wiki/api/v2/pages/${pageId}`, {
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
