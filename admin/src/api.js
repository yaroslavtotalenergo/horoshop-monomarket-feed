// GitHub API Client (optimized with raw media type & UTF-8 TextEncoder/TextDecoder)

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const binary = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export class GitHubApi {
  constructor(token, owner, repo) {
    this.token = token;
    this.owner = owner;
    this.repo = repo;
    this.baseUrl = `https://api.github.com/repos/${owner}/${repo}`;
  }

  getHeaders(accept = 'application/vnd.github.v3+json') {
    return {
      'Authorization': `token ${this.token}`,
      'Accept': accept,
      'Content-Type': 'application/json'
    };
  }

  /**
   * Fast single-request raw UTF-8 read (no Base64 overhead, works for files >1MB).
   */
  async getFile(path) {
    try {
      const url = `${this.baseUrl}/contents/${path}?timestamp=${Date.now()}`;
      const response = await fetch(url, {
        headers: this.getHeaders('application/vnd.github.raw')
      });
      if (response.ok) {
        const content = await response.text();
        return { content, sha: null, notFound: false };
      }
      if (response.status === 404) {
        return { content: null, sha: null, notFound: true };
      }

      // Fallback via JSON API + git_url if raw header failed
      const metaRes = await fetch(url, { headers: this.getHeaders() });
      if (!metaRes.ok) {
        if (metaRes.status === 404) return { content: null, sha: null, notFound: true };
        throw new Error(`Failed to fetch ${path}: ${metaRes.statusText}`);
      }
      const data = await metaRes.json();
      let content = '';
      if (data.encoding === 'none' && data.git_url) {
        const blobUrl = `${data.git_url}${data.git_url.includes('?') ? '&' : '?'}t=${Date.now()}`;
        const blobRes = await fetch(blobUrl, { headers: this.getHeaders() });
        const blobData = await blobRes.json();
        content = base64ToUtf8(blobData.content || '');
      } else if (data.content) {
        content = base64ToUtf8(data.content);
      }
      return { content, sha: data.sha || null, notFound: false };
    } catch (e) {
      console.error(e);
      return { content: null, sha: null, notFound: false, error: e };
    }
  }

  async getFileSha(path) {
    try {
      const response = await fetch(`${this.baseUrl}/contents/${path}?timestamp=${Date.now()}`, {
        headers: this.getHeaders()
      });
      if (!response.ok) {
        if (response.status === 404) return null;
        throw new Error(`Failed to fetch SHA for ${path}: ${response.statusText}`);
      }
      const data = await response.json();
      return data.sha || null;
    } catch (e) {
      console.error(e);
      return null;
    }
  }

  async saveFile(path, contentStr, _sha, message) {
    const latestSha = await this.getFileSha(path);
    const encoded = utf8ToBase64(contentStr);
    const body = { message, content: encoded };
    if (latestSha) body.sha = latestSha;

    const response = await fetch(`${this.baseUrl}/contents/${path}`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const errBody = await response.text();
      throw new Error(`Failed to save ${path}: ${response.status} ${response.statusText} — ${errBody}`);
    }

    return await response.json();
  }

  async triggerWorkflow(workflowId = 'update-feeds.yml', ref = 'main') {
    const response = await fetch(`${this.baseUrl}/actions/workflows/${workflowId}/dispatches`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ ref })
    });

    if (!response.ok) {
      throw new Error(`Failed to trigger workflow: ${response.statusText}`);
    }
  }

  async getWorkflowRuns(limit = 10) {
    try {
      const response = await fetch(`${this.baseUrl}/actions/runs?per_page=${limit}`, {
        headers: this.getHeaders()
      });
      if (!response.ok) return [];
      const data = await response.json();
      return data.workflow_runs || [];
    } catch (e) {
      console.error(e);
      return [];
    }
  }
}
