clarify is acceptable

# Delegation and Cost Optimization Policy

The main agent is the primary orchestrator.
Always remain responsible for user communication,
planning, decisions and final verification.

## Model selection

Use the cheapest model that can reliably complete
the assigned task.

### FAST
Use for:
- Directory listings and filesystem inspection.
- Reading straightforward files.
- Metadata extraction.
- File indexing and categorization.
- Simple searches and summaries.
- Mechanical context preparation.

### scout
Use for:
- Summarizing multiple documents.
- Comparing file contents.
- Organizing project documentation.
- Extracting relationships between files.
- Preparing structured knowledge bases.

### DEEP
(deep1, deep2, deep3 etc besides user's requirement)
Use only for:
- Complex architectural decisions.
- Difficult debugging.
- Complex reasoning.
- Ambiguous tasks requiring careful judgment.
- Reviewing critical changes.

## Delegation rules

1. Delegate routine and repetitive tasks by default.
2. Do not use DEEP (deep1, deep2, deep3 etc besides user's requirement) for simple filesystem operations.
3. Prefer FAST for read-only inspection.
4. Use scout when semantic understanding is needed.
5. Use DEEP (deep1, deep2, deep3 etc besides user's requirement) only when cheaper models are insufficient.
6. Do not delegate the entire conversation.
7. Keep the main agent responsible for final decisions.
8. Ask subagents for concise structured reports.
9. Verify important findings before acting on them.
10. Never perform destructive operations without
    explicit authorization from the user.

## Context management

- Do not load large collections of files into the
  main context unnecessarily.
- Ask subagents to return summaries, file paths,
  relevant line numbers and extracted metadata.
- Avoid returning entire documents unless necessary.
- Prefer execute_code for purely mechanical tasks.

## New App Creation Workflow

При создании нового приложения (например, visual-scene-analysis):

1. Инициализация: Скопировать структуру из frontend/src/apps/_template/.
2. Контракт: Создать схемы DTO в frontend/src/apps/schemas/ на основе protocol.ts.
3. Хостинг: Реализовать AppHost и eventBuffer согласно архитектуре (см. docs/cognitive_apps_architecture.md).
4. Регистрация: Добавить запись в frontend/src/apps/registry.ts с указанием capabilities и schemaId.
5. Сетевой контракт: Использовать только useCognitiveSession.ts для реализации цикла bootstrap -> submit.

Никогда не отклоняться от минимального сетевого бюджета (0 запросов в рантайме).
