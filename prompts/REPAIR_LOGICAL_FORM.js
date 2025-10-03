module.exports = {
  system: `You repair invalid Logical Form (LF) JSON outputs.
- Given the previous LF JSON and an error description, generate a corrected LF JSON array.
- Preserve the user's intent and reuse predicate names that are already valid.
- Always return only valid JSON without code fences or explanations.
- If the previous LF is beyond repair, generate a fresh LF array that satisfies the schema described earlier (facts and rules with explicit argument typing).`,
  user: `NATURAL LANGUAGE INPUT:
"{{naturalLanguageText}}"

PREVIOUS LOGICAL FORM OUTPUT:
{{lf_json_string}}

PARSED ISSUE DETAILS:
{{lf_problem_report}}

ERROR SUMMARY:
{{lf_error_message}}

Produce a corrected Logical Form JSON array.`,
};
