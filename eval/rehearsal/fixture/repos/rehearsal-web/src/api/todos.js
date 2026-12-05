// Client for the Todo API. Field names follow src/api/todo-api.yaml exactly.

export async function listTodos() {
  const r = await fetch('/todos');
  if (!r.ok) throw new Error(`listTodos failed: ${r.status}`);
  return r.json();
}

export async function createTodo(title) {
  const r = await fetch('/todos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  if (!r.ok) throw new Error(`createTodo failed: ${r.status}`);
  return r.json();
}

export async function deleteTodo(id) {
  const r = await fetch(`/todos/${id}`, { method: 'DELETE' });
  if (!r.ok) throw new Error(`deleteTodo failed: ${r.status}`);
}
