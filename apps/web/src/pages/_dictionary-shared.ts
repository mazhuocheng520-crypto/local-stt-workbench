export type DictionaryFormState = {
  name: string;
  scope: "global" | "project";
  projectId: string;
  description: string;
  priority: string;
  enabled: boolean;
};

export type EntryDraft = {
  pattern: string;
  replacement: string;
  matchType: "exact" | "contains";
  caseSensitive: boolean;
  priority: string;
  enabled: boolean;
  note: string;
};

export const emptyDictionaryForm: DictionaryFormState = {
  name: "",
  scope: "global",
  projectId: "",
  description: "",
  priority: "100",
  enabled: true,
};

export const emptyEntryDraft: EntryDraft = {
  pattern: "",
  replacement: "",
  matchType: "exact",
  caseSensitive: true,
  priority: "100",
  enabled: true,
  note: "",
};
