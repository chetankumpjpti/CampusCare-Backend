
const COLLEGE_KEYWORDS = [
  "campuscare",
  "college",
  "university",
  "assignment",
  "notice",
  "complaint",
  "department",
  "hod",
  "faculty",
  "student",
  "college admin",
  "academic",
  "syllabus",
  "exam",
  "examination",
  "attendance",
  "fee structure",
  "college rules",
  "uploaded document",
  "uploaded file",
  "my assignment",
  "my college",
  "jenkins assignment",
  "assignment no",
  "assignment number",
  // Campus facilities and services
  "campus",
  "scholarship",
  "admission",
  "hostel",
  "canteen",
  "timetable",
  // Library — use compound phrases only to avoid matching "library" in programming contexts
  "library hours",
  "library timing",
  "library timings",
  "library close",
  "library open",
  "campus library",
  "college library",
  // Office and room queries
  "office hours",
  "room number",
];

const RESEARCH_KEYWORDS = [
  "research",
  "research report",
  "research paper",
  "literature review",
  "methodology",
  "abstract",
  "case study",
  "comparative analysis",
  "research on",
  "analyze in detail",
  "detailed report",
  "impact of",
  "latest developments",
  "future scope",
  "real world examples",
  "challenges and benefits",
];

const GENERAL_OVERRIDE_KEYWORDS = [
  "what is artificial intelligence",
  "what is machine learning",
  "why is the sky blue",
  "explain photosynthesis",
  "write a python program",
  "write a javascript program",
  "solve this math",
  "general knowledge",
];

export const detectAIIntent = (prompt) => {
  const normalizedPrompt = prompt
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const isGeneralOverride = GENERAL_OVERRIDE_KEYWORDS.some(
    (keyword) => normalizedPrompt.includes(keyword)
  );

  if (isGeneralOverride) {
    return "general";
  }

  // Research intent gets priority over generic college keywords.
  const needsResearch = RESEARCH_KEYWORDS.some(
    (keyword) => normalizedPrompt.includes(keyword)
  );

  if (needsResearch) {
    return "research";
  }

  const needsCollegeKnowledge = COLLEGE_KEYWORDS.some(
    (keyword) => normalizedPrompt.includes(keyword)
  );

  if (needsCollegeKnowledge) {
    return "college";
  }

  return "general";
};
