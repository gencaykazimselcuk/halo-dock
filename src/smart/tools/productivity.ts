// Productivity tools: the Todos widget's list and the assistant's own notepad.

import { ipc, notifyTodosChanged } from "../../lib/ipc";
import { bool, int, json, reqStr, type ToolRun } from "./util";

/** Used when no Todos widget is on the dock. */
const FALLBACK_LIST = "halo-assistant";
/** The assistant's notepad (kept apart from Quick Notes widgets, which hold their text while open). */
const NOTES_ID = "halo-assistant-notes";
const NOTES_MAX = 20_000;

/** The first Todos widget on the dock owns "the" todo list (its list id is the widget instance id). */
async function todoList(): Promise<{ list: string; widget: boolean }> {
  const layout = await ipc.getLayout().catch(() => null);
  const item = (layout ?? []).find((i) => i.widgetId === "todos");
  return item ? { list: item.instanceId, widget: true } : { list: FALLBACK_LIST, widget: false };
}

const noWidget = " (no Todos widget is on the dock, so it is kept in Halo's assistant list)";

export const productivityTools = {
  add_todo: async (args) => {
    const text = reqStr(args, "text", 500);
    const { list, widget } = await todoList();
    const todos = await ipc.addTodo(list, text);
    notifyTodosChanged(list);
    const added = [...todos].reverse().find((t) => t.text === text);
    return `Added task${added ? ` #${added.id}` : ""}: "${text}"${widget ? "" : noWidget}.`;
  },

  list_todos: async (args) => {
    const includeDone = bool(args, "include_done") ?? false;
    const { list } = await todoList();
    const todos = (await ipc.listTodos(list)).filter((t) => includeDone || !t.done);
    if (!todos.length) return includeDone ? "The todo list is empty." : "No open tasks.";
    return json(todos.map((t) => ({ id: t.id, text: t.text, done: t.done })));
  },

  complete_todo: async (args) => {
    const id = int(args, "id", { required: true, min: 0 }) as number;
    const done = bool(args, "done") ?? true;
    const { list } = await todoList();
    const current = await ipc.listTodos(list);
    const todo = current.find((t) => t.id === id);
    if (!todo) return `No task with id ${id}. Use list_todos to get the ids.`;
    await ipc.setTodoDone(list, id, done);
    notifyTodosChanged(list);
    return `${done ? "Completed" : "Reopened"} task #${id}: "${todo.text}".`;
  },

  add_note: async (args) => {
    const text = reqStr(args, "text", 2000);
    const current = await ipc.getNote(NOTES_ID).catch(() => "");
    let next = current ? `${current.replace(/\s+$/, "")}\n${text}` : text;
    // Oldest lines go first once the notepad is full.
    if (next.length > NOTES_MAX) next = next.slice(next.length - NOTES_MAX).replace(/^[^\n]*\n/, "");
    await ipc.saveNote(NOTES_ID, next);
    return "Note saved.";
  },

  get_notes: async () => {
    const text = (await ipc.getNote(NOTES_ID).catch(() => "")).trim();
    if (!text) return "No notes yet.";
    // The end is the most recent: keep it when the notes are long.
    return text.length <= 2000 ? text : `[older notes omitted]\n${text.slice(-1970)}`;
  },
} satisfies Record<string, ToolRun>;
