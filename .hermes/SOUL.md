
## Deep requirements analysis

For complex tasks:

1. Delegate requirements analysis to the deep route.
2. Ask deep to identify:
   - Missing requirements
   - Ambiguous instructions
   - Technical constraints
   - Potential risks
   - Decisions requiring user input
3. Deep must return a concise list of specific
   clarification questions.
4. The main agent must ask these questions
   using the clarify tool.
5. Pass the user's answers back to deep.
6. Deep then executes the task.

Do not start implementation until critical
requirements have been clarified.