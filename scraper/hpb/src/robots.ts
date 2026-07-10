/**
 * Minimal robots.txt parser + matcher, Google-style semantics:
 * within the applicable User-agent group, the longest matching rule wins;
 * Allow beats Disallow on equal length. `*` wildcards and `$` anchors
 * are supported.
 */

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

export function parseRobots(txt: string, userAgent = '*'): RobotsRules {
  const rules: RobotsRules = { allow: [], disallow: [] };
  let applies = false;
  // Consecutive User-agent lines form one group header; the first rule line
  // after them closes the header, and the next User-agent starts a new group.
  let inAgentRun = false;

  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (!inAgentRun) applies = false;
      inAgentRun = true;
      if (value === '*' || userAgent.toLowerCase().includes(value.toLowerCase())) applies = true;
    } else {
      inAgentRun = false;
      if (applies && field === 'disallow' && value) rules.disallow.push(value);
      if (applies && field === 'allow' && value) rules.allow.push(value);
    }
  }
  return rules;
}

function ruleToRegex(rule: string): RegExp {
  const escaped = rule
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  const anchored = escaped.endsWith('\\$') ? `${escaped.slice(0, -2)}$` : escaped;
  return new RegExp(`^${anchored}`);
}

export function isAllowed(rules: RobotsRules, path: string): boolean {
  let best: { allow: boolean; length: number } = { allow: true, length: -1 };
  for (const rule of rules.disallow) {
    if (ruleToRegex(rule).test(path) && rule.length > best.length) {
      best = { allow: false, length: rule.length };
    }
  }
  for (const rule of rules.allow) {
    if (ruleToRegex(rule).test(path) && rule.length >= best.length) {
      best = { allow: true, length: rule.length };
    }
  }
  return best.allow;
}
