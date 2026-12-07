/**
 * Built-in Agent Workflows — Pre-configured workflow templates.
 */

import { v4 as uuid } from 'uuid'
import type { AgentWorkflow, WorkflowStep } from '../types/agent-workflows'

function step(type: WorkflowStep['type'], label: string, overrides: Partial<WorkflowStep> = {}): WorkflowStep {
  return { id: uuid(), type, label, ...overrides }
}

// ── Research Topic ────────────────────────────────────────────

const researchTopic: AgentWorkflow = {
  id: 'builtin-research-topic',
  name: '研究主题',
  description: '搜索网络，抓取最佳结果并总结',
  icon: 'Search',
  steps: [
    step('user_input', '输入主题', { userInputPrompt: '要研究什么主题？' }),
    step('tool', '搜索网络', {
      toolName: 'web_search',
      toolArgTemplates: { query: '{{user_input}}' },
    }),
    step('prompt', '选择最佳链接', {
      prompt: 'Based on the search results below, pick the single best URL to read for comprehensive information about "{{user_input}}".\n\nSearch results:\n{{last_output}}\n\nRespond with ONLY the URL, nothing else.',
      allowedTools: [],
    }),
    step('tool', '抓取页面内容', {
      toolName: 'web_fetch',
      toolArgTemplates: { url: '{{last_output}}' },
    }),
    step('prompt', '总结发现', {
      prompt: 'Summarize the following content about "{{user_input}}" in a clear, structured way. Use bullet points for key facts.\n\nContent:\n{{last_output}}',
      allowedTools: [],
    }),
    step('memory_save', '保存到记忆', {
      memorySave: {
        type: 'reference',
        titleTemplate: 'Research: {{user_input}}',
        contentTemplate: '{{last_output}}',
        tags: ['research', 'workflow'],
      },
    }),
  ],
  variables: {},
  isBuiltIn: true,
  createdAt: Date.now(),
  updatedAt: Date.now(),
}

// ── Summarize URL ─────────────────────────────────────────────

const summarizeUrl: AgentWorkflow = {
  id: 'builtin-summarize-url',
  name: '总结链接',
  description: '抓取链接并生成简洁摘要',
  icon: 'FileText',
  steps: [
    step('user_input', '输入链接', { userInputPrompt: '输入要总结的链接：' }),
    step('tool', '抓取页面', {
      toolName: 'web_fetch',
      toolArgTemplates: { url: '{{user_input}}' },
    }),
    step('prompt', '生成摘要', {
      prompt: 'Provide a concise summary of this page content. Include key points as bullet points.\n\nURL: {{user_input}}\n\nContent:\n{{last_output}}',
      allowedTools: [],
    }),
  ],
  variables: {},
  isBuiltIn: true,
  createdAt: Date.now(),
  updatedAt: Date.now(),
}

// ── Code Review ───────────────────────────────────────────────

const codeReview: AgentWorkflow = {
  id: 'builtin-code-review',
  name: '代码审查',
  description: '读取文件并给出代码审查',
  icon: '代码',
  steps: [
    step('user_input', 'Enter file path', { userInputPrompt: 'Enter the file path to review:' }),
    step('tool', 'Read file', {
      toolName: 'file_read',
      toolArgTemplates: { path: '{{user_input}}' },
    }),
    step('prompt', 'Review code', {
      prompt: `Review the following code from "{{user_input}}". Check for:
- Bugs and potential errors
- Security issues
- Performance concerns
- Code style and readability
- Suggestions for improvement

Code:
{{last_output}}

Provide a structured review with severity levels (critical/warning/info).`,
      allowedTools: [],
    }),
  ],
  variables: {},
  isBuiltIn: true,
  createdAt: Date.now(),
  updatedAt: Date.now(),
}

// ── Export ─────────────────────────────────────────────────────

export const BUILT_IN_WORKFLOWS: AgentWorkflow[] = [
  researchTopic,
  summarizeUrl,
  codeReview,
]
