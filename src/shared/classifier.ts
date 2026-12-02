import type { Category } from './types';

export interface Classification {
  category: Category;
  confidence: number; // 0..1
  scores: Partial<Record<Category, number>>;
}

type Rule = [pattern: RegExp, weight: number];

const r = (src: string, w = 1): Rule => [new RegExp(src, 'iu'), w];

/**
 * Keyword / pattern rules (English + Hinglish + Devanagari).
 * Heuristic on purpose: it runs on every utterance and must add no latency.
 */
const RULES: Record<Exclude<Category, 'general'>, Rule[]> = {
  coding: [
    r('\\b(write|implement|code|program|develop|create)\\b.{0,40}\\b(function|program|code|algorithm|method|class|script|query)\\b', 4),
    r('\\b(leetcode|hackerrank|dsa|data structures?|algorithms?)\\b', 3),
    r('\\b(reverse|sort|search|merge|traverse|detect|find|remove|rotate|flatten)\\b.{0,30}\\b(string|array|list|linked list|tree|graph|matrix|stack|queue|heap|numbers?)\\b', 4),
    r('\\b(two sum|palindrome|fibonacci|anagram|binary search|bubble sort|quick ?sort|merge ?sort|dynamic programming|memoization|recursion|backtracking|bfs|dfs|trie|sliding window|lru cache|n-?queens|knapsack)\\b', 4),
    r('\\b(time|space) complexity\\b|\\bbig[- ]?o\\b', 3),
    r('\\b(pseudo ?code|edge cases?|brute force|optimi[sz]e (?:this|the) (?:code|solution))\\b', 2),
    r('(code|program) (likho|bana|banao|batao)|कोड (लिखो|लिखिए|बनाओ)|प्रोग्राम (लिखो|लिखिए)', 4),
  ],
  system_design: [
    r('\\bsystem design\\b|\\bhigh[- ]level design\\b|\\barchitecture\\b', 3),
    r('\\bdesign (a|an|the)\\b.{0,50}\\b(system|service|platform|application|app|api|architecture|feed|chat|shortener|cache|queue|rate limiter|notification)', 4),
    r('\\b(scalab\\w+|load balanc\\w+|high availability|fault toleran\\w+|horizontal scaling|vertical scaling|sharding|partitioning|replication|consistent hashing|cdn|message queue|kafka|rabbitmq|event[- ]driven|cap theorem|eventual consistency|throughput|latency budget)\\b', 2),
    r('\\b(url shortener|rate limiter|news feed|twitter|instagram|uber|whatsapp|netflix|youtube|dropbox|ticketmaster|bookmyshow)\\b.{0,30}\\b(design|system|architecture|scale)', 3),
    r('\\bmicroservices?\\b', 1),
  ],
  database: [
    r('\\b(sql|nosql|mysql|postgres(?:ql)?|oracle|mongodb|cassandra|redis|dynamodb|sqlite|database|rdbms|dbms)\\b', 3),
    r('\\b(join|inner join|left join|group by|having|index(?:es|ing)?|normali[sz]ation|denormali[sz]ation|acid|transaction|isolation level|deadlock|primary key|foreign key|stored procedure|trigger|view|query optimi[sz]ation|execution plan|b-?tree|window function|cte)\\b', 2),
    r('\\b(write|find|get|select)\\b.{0,40}\\b(query|sql)\\b', 3),
    r('डेटाबेस|एसक्यूएल', 3),
  ],
  behavioral: [
    r('\\btell me about a time\\b|\\bdescribe a (time|situation|situation where|instance)\\b|\\bgive (me )?an example of (a )?time\\b|\\bhave you ever\\b', 5),
    r('\\b(conflict|disagree(?:ment)?|failure|failed|mistake|challenge|difficult (?:coworker|colleague|situation|stakeholder)|pressure|tight deadline|deadline|proud of|feedback|criticism|teamwork|collaborat\\w+|handled|overcame|went wrong|star method)\\b', 2),
    r('\\bhow do you (handle|deal with|manage) (stress|pressure|conflict|failure|criticism)\\b', 4),
  ],
  hr: [
    r('\\btell me about yourself\\b|\\bintroduce yourself\\b|\\bwalk me through your (resume|cv|background)\\b', 6),
    r('\\b(strengths?|weakness(?:es)?|salary|expected (?:ctc|salary|compensation)|notice period|current (?:ctc|salary)|why should we hire|why do you want to (?:join|work)|why are you (?:leaving|looking|switching)|where do you see yourself|five years|5 years|hobbies|relocat\\w+|work[- ]life balance|why this company|what do you know about (?:us|our company)|career goals?|gap in (?:your )?(?:resume|career)|why did you leave)\\b', 4),
    r('अपने बारे में|apne (baare|bare|baarey) mein|\\bnotice period\\b|सैलरी|salary kitni', 5),
  ],
  management: [
    r('\\b(manage|managing|lead|leading|leadership|mentor\\w*|delegat\\w+|stakeholders?|performance review|underperform\\w+|hiring|firing|team morale|motivat\\w+|people management|1:1|one[- ]on[- ]one|okrs?|budget(?:ing)?|resource allocation|cross[- ]functional|conflict (?:in|within) (?:your |a )?team|engineering manager|team lead|scrum master|project management|risk management)\\b', 2),
    r('\\bhow do you (manage|lead|motivate|prioriti[sz]e (?:work|tasks) for) (a |your )?team\\b', 4),
  ],
  product: [
    r('\\b(product manager|product management|product sense|product strategy|roadmap|prioriti[sz]ation framework|rice|moscow|north star|kpis?|metrics?|success metrics?|a/b test\\w*|user stories|user story|mvp|go[- ]to[- ]market|gtm|product[- ]market fit|retention|churn|funnel|customer (?:segment|persona|journey)|market sizing|competitive analysis|pricing strategy)\\b', 2),
    r('\\bhow would you (improve|launch|measure|prioriti[sz]e|price)\\b', 4),
    r('\\bif you were (the )?pm\\b|\\bdesign a product\\b', 4),
  ],
  software_engineering: [
    r('\\b(solid principles?|design patterns?|singleton|factory pattern|observer pattern|dependency injection|oop|object[- ]oriented|polymorphism|inheritance|encapsulation|abstraction|ci/?cd|unit tests?|integration tests?|test[- ]driven|tdd|code review|refactor\\w*|clean code|technical debt|agile|scrum|sdlc|version control|git (?:rebase|merge|flow)|branching strategy|rest(?:ful)? api|graphql|api versioning|monolith|clean architecture|domain[- ]driven|ddd|mvc|mvvm)\\b', 2),
    r('\\bbest practices\\b|\\bsoftware engineering\\b', 2),
  ],
  devops_cloud: [
    r('\\b(docker|dockerfile|containers?|kubernetes|k8s|helm|terraform|ansible|jenkins|gitlab ci|github actions|argo ?cd|ci/?cd pipeline|devops|sre|infrastructure as code|iac|aws|azure|gcp|google cloud|ec2|s3|lambda|eks|ecs|cloudformation|iam|vpc|route ?53|cloudwatch|prometheus|grafana|observability|monitoring|logging|elk|serverless|blue[- ]green|canary|rolling (?:update|deployment)|autoscal\\w+|nginx|linux|bash)\\b', 3),
    r('\\bcloud\\b|\\bdeployment\\b|\\bpipeline\\b', 1),
  ],
  technical: [
    r('\\b(javascript|typescript|react(?:\\.?js)?|react native|node(?:\\.?js)?|express|next\\.?js|angular|vue|python|django|flask|fastapi|java|spring(?: boot)?|c\\+\\+|golang|go lang|rust|kotlin|swift|html|css|dom|closures?|hoisting|event loop|promises?|async|await|callbacks?|prototype|hooks?|useeffect|usestate|virtual dom|redux|state management|webpack|babel|http|https|tcp|dns|cors|jwt|oauth|authentication|authorization|websockets?|multithreading|thread|process|garbage collection|memory leak|caching|api)\\b', 2),
    r('\\b(what is|explain|difference between|how does)\\b.{0,60}\\b(work|works|mean|different)\\b', 1),
  ],
};

// Order used to break exact ties: more specific categories first.
const PRIORITY: Category[] = [
  'coding',
  'system_design',
  'database',
  'hr',
  'behavioral',
  'product',
  'management',
  'devops_cloud',
  'software_engineering',
  'technical',
];

export function classifyQuestion(text: string): Classification {
  const scores: Partial<Record<Category, number>> = {};
  for (const cat of PRIORITY) {
    let s = 0;
    for (const [re, w] of RULES[cat as Exclude<Category, 'general'>]) {
      const m = text.match(re);
      if (m) s += w;
    }
    if (s > 0) scores[cat] = s;
  }

  let best: Category = 'general';
  let bestScore = 0;
  let total = 0;
  for (const cat of PRIORITY) {
    const s = scores[cat] ?? 0;
    total += s;
    if (s > bestScore) {
      best = cat;
      bestScore = s;
    }
  }
  if (bestScore === 0) return { category: 'general', confidence: 0.2, scores };
  const confidence = Math.min(1, 0.35 + (bestScore / total) * 0.4 + Math.min(bestScore, 8) * 0.03);
  return { category: best, confidence: Number(confidence.toFixed(2)), scores };
}
