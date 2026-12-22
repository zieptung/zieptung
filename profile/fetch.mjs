// Fetches public GitHub data for the profile cards into profile/data/github.json.
// With GITHUB_TOKEN set (as in GitHub Actions) it uses the GraphQL API.
// Without a token it falls back to public endpoints, and if those fail it
// exits without error so render.mjs can draw cards with labelled sample data.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const login = config.username;
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const UA = { 'User-Agent': `${login}-profile-cards` };


async function getJson(url, headers = {}) {
  const auth = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(url, { headers: { ...UA, ...auth, Accept: 'application/vnd.github+json', ...headers } });
  if (!res.ok) throw Object.assign(new Error(`${res.status} ${res.statusText} for ${url}`), { status: res.status });
  return res.json();
}

async function viaGraphql() {
  const query = `query($login: String!) {
    user(login: $login) {
      name createdAt
      followers { totalCount }
      repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100) {
        totalCount
        nodes {
          name stargazerCount
          languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
        }
      }
      contributionsCollection {
        totalCommitContributions totalPullRequestContributions totalIssueContributions
        contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
      }
    }
  }`;
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { ...UA, Authorization: `bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { login } }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`GraphQL: ${JSON.stringify(body.errors || body).slice(0, 300)}`);
  const u = body.data.user;
  const cc = u.contributionsCollection;
  return {
    source: 'graphql',
    followers: u.followers.totalCount,
    repos: u.repositories.nodes.map((r) => ({
      name: r.name,
      stars: r.stargazerCount,
      languages: r.languages.edges.map((e) => ({ name: e.node.name, color: e.node.color, size: e.size })),
    })),
    repoCount: u.repositories.totalCount,
    year: {
      contributions: cc.contributionCalendar.totalContributions,
      commits: cc.totalCommitContributions,
      prs: cc.totalPullRequestContributions,
      issues: cc.totalIssueContributions,
    },
    calendar: cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount }))),
  };
}

async function viaPublic() {
  const user = await getJson(`https://api.github.com/users/${login}`);
  const list = await getJson(`https://api.github.com/users/${login}/repos?per_page=100&type=owner`);
  const own = list.filter((r) => !r.fork);
  const repos = [];
  for (const r of own) {
    const langs = await getJson(r.languages_url);
    repos.push({ name: r.name, stars: r.stargazers_count, languages: Object.entries(langs).map(([name, size]) => ({ name, color: null, size })) });
  }

  // Contribution calendar from the public profile graph.
  const html = await (await fetch(`https://github.com/users/${login}/contributions`, { headers: UA })).text();
  const cells = new Map();
  for (const m of html.matchAll(/<td[^>]*data-date="(\d{4}-\d{2}-\d{2})"[^>]*id="([^"]+)"/g)) cells.set(m[2], { date: m[1], count: 0 });
  for (const m of html.matchAll(/<tool-tip[^>]*for="([^"]+)"[^>]*>(\d+) contributions? on/g)) {
    const c = cells.get(m[1]);
    if (c) c.count = Number(m[2]);
  }
  const calendar = [...cells.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (calendar.length < 300) throw new Error('could not read the contribution calendar');

  const since = calendar[0].date;
  const search = async (kind, q) => (await getJson(`https://api.github.com/search/${kind}?per_page=1&q=${encodeURIComponent(q)}`)).total_count;
  return {
    source: 'public',
    followers: user.followers,
    repos,
    repoCount: own.length,
    year: {
      contributions: calendar.reduce((s, d) => s + d.count, 0),
      commits: await search('commits', `author:${login} author-date:>=${since}`),
      prs: await search('issues', `author:${login} type:pr created:>=${since}`),
      issues: await search('issues', `author:${login} type:issue created:>=${since}`),
    },
    calendar,
  };
}

// The repos named in config.showRepos, in that order. "name" means one of your own;
// "owner/name" also works. A wrong name or a private repo is skipped with a warning.
async function viaShowRepos() {
  const warn = (msg) => console.log(`${process.env.GITHUB_ACTIONS ? '::warning file=profile/config.json::' : 'Warning: '}${msg}`);
  const found = await Promise.all((config.showRepos || []).map(async (name) => {
    const [owner, repo] = name.includes('/') ? name.split('/') : [login, name];
    try {
      const r = await getJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
      if (r.private) return warn(`showRepos: "${name}" is private, so it is not shown.`);
      return { key: name, name: r.name, url: r.html_url, description: r.description || '', language: r.language || '', stars: r.stargazers_count, topics: r.topics || [] };
    } catch (err) {
      if (err.status !== 404) throw err;
      return warn(`showRepos: no public repo called "${name}", so it is not shown.`);
    }
  }));
  return found.filter(Boolean);
}

let raw;
if (token) {
  try {
    raw = await viaGraphql();
  } catch (err) {
    console.log(`GraphQL failed (${err.message}); trying public endpoints.`);
  }
}
let showcase;
try {
  raw ||= await viaPublic();
  showcase = await viaShowRepos();
} catch (err) {
  if (token) throw err; // In Actions a failure should be visible.
  console.log(`No GITHUB_TOKEN and public fetch failed (${err.message}).`);
  console.log('Cards will be drawn with sample data. Set GITHUB_TOKEN to fetch real numbers.');
  process.exit(0);
}

const data = {
  fetchedAt: new Date().toISOString(),
  source: raw.source,
  totals: {
    ...raw.year,
    stars: raw.repos.reduce((s, r) => s + r.stars, 0),
    repos: raw.repoCount,
    followers: raw.followers,
  },
  repos: raw.repos,
  showcase,
  calendar: raw.calendar,
};

await mkdir(path.join(here, 'data'), { recursive: true });
await writeFile(path.join(here, 'data', 'github.json'), JSON.stringify(data, null, 2));
console.log(`Saved ${data.calendar.length} days, ${raw.repos.length} repos (${raw.source}) to profile/data/github.json`);
