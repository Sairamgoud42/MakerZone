// Conventional Commits, checked by .husky/commit-msg.
const config = {
  extends: ["@commitlint/config-conventional"],
  rules: {
    // Subjects often start with a product name (Zod, Supabase, Razorpay).
    "subject-case": [0],
  },
};

export default config;
