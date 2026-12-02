// Canonical technology names used by the resume parser (and for skill normalisation).
// Entry: canonical name, optional aliases (matched case-insensitively as whole tokens).

type Entry = string | [canonical: string, ...aliases: string[]];

const ENTRIES: Entry[] = [
  // Languages
  'JavaScript', ['TypeScript', 'TS'], 'Python', 'Java', ['C++', 'cpp'], ['C#', 'csharp'], 'C', 'Go', ['Golang'], 'Rust',
  'Kotlin', 'Swift', 'Ruby', 'PHP', 'Scala', 'R', 'Dart', 'Bash', 'Shell', 'PowerShell', 'SQL', 'PL/SQL', 'T-SQL', 'HTML', 'CSS', 'SASS', 'SCSS',
  // Frontend
  ['React', 'React.js', 'ReactJS'], 'React Native', ['Next.js', 'NextJS'], 'Redux', 'Zustand', 'Angular', ['Vue', 'Vue.js', 'VueJS'], 'Svelte',
  'Tailwind CSS', 'Bootstrap', 'Material UI', 'Webpack', 'Vite', 'Babel', 'Jest', 'Cypress', 'Playwright', 'Storybook', 'jQuery', 'GraphQL', 'Apollo',
  // Backend
  ['Node.js', 'Node', 'NodeJS'], ['Express', 'Express.js', 'ExpressJS'], 'NestJS', 'Django', 'Flask', 'FastAPI', 'Spring Boot', 'Spring', 'Hibernate',
  '.NET', 'ASP.NET', 'Laravel', 'Rails', 'Ruby on Rails', 'gRPC', 'REST', 'RESTful', 'WebSocket', 'Microservices', 'Kafka', 'RabbitMQ', 'Celery',
  // Mobile
  'Android', 'iOS', 'Flutter', 'Expo', 'SwiftUI', 'Jetpack Compose',
  // Data / DB
  'PostgreSQL', ['Postgres'], 'MySQL', 'MongoDB', 'Redis', 'SQLite', 'Oracle', 'SQL Server', 'DynamoDB', 'Cassandra', 'Elasticsearch', 'Firebase',
  'Snowflake', 'BigQuery', 'Spark', 'Hadoop', 'Airflow', 'dbt', 'Pandas', 'NumPy', 'scikit-learn', 'TensorFlow', 'PyTorch', 'Tableau', 'Power BI',
  // DevOps / cloud
  'AWS', 'Azure', ['GCP', 'Google Cloud'], 'Docker', 'Kubernetes', ['K8s'], 'Terraform', 'Ansible', 'Jenkins', 'GitHub Actions', 'GitLab CI', 'ArgoCD',
  'Helm', 'Prometheus', 'Grafana', 'Datadog', 'Nginx', 'Linux', 'CI/CD', 'EC2', 'S3', 'Lambda', 'CloudFormation', 'ELK',
  // Tools & practices
  'Git', 'GitHub', 'GitLab', 'Jira', 'Agile', 'Scrum', 'TDD', 'OAuth', 'JWT', 'OpenAPI', 'Swagger', 'Postman', 'Figma',
  // AI
  'LangChain', 'OpenAI', 'Hugging Face', 'LLM', 'NLP', 'Machine Learning', 'Deep Learning',
];

export interface TechMatcher {
  canonical: string;
  regex: RegExp;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

function buildRegex(term: string): RegExp {
  // Custom boundaries so that C++, C#, .NET, Node.js work (\b does not).
  return new RegExp(`(?<![A-Za-z0-9_+#.])${escapeRegex(term)}(?![A-Za-z0-9_+#]|\\.[A-Za-z0-9])`, 'i');
}

// Short or ambiguous names that must be written with exact casing to count.
const CASE_SENSITIVE = new Set(['R', 'C', 'Go', 'Swift', 'Spring', 'Node', 'TS', 'Express', 'Oracle', 'Lambda', 'Expo', 'Helm', 'Vite', 'Git']);

export const TECH_MATCHERS: TechMatcher[] = ENTRIES.flatMap((e) => {
  const [canonical, ...aliases] = Array.isArray(e) ? e : [e];
  const terms = [canonical, ...aliases];
  return terms.map((t) => ({
    canonical,
    regex: CASE_SENSITIVE.has(t) ? new RegExp(buildRegex(t).source) : buildRegex(t),
  }));
});

/** Returns canonical technology names found in the text, in order of first appearance. */
export function findTechnologies(text: string): string[] {
  const hits: { name: string; index: number }[] = [];
  const seen = new Set<string>();
  for (const { canonical, regex } of TECH_MATCHERS) {
    if (seen.has(canonical)) continue;
    const m = regex.exec(text);
    if (m) {
      seen.add(canonical);
      hits.push({ name: canonical, index: m.index });
    }
  }
  return hits.sort((a, b) => a.index - b.index).map((h) => h.name);
}
