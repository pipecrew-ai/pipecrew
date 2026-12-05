import { useEffect, useState } from 'react';
import { listTodos, deleteTodo } from './api/todos.js';

export default function App({ api = { listTodos, deleteTodo } }) {
  const [todos, setTodos] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.listTodos().then(setTodos).catch(e => setError(e.message));
  }, [api]);

  async function remove(id) {
    await api.deleteTodo(id);
    setTodos(ts => ts.filter(t => t.id !== id));
  }

  if (error) return <p role="alert">Could not load todos.</p>;
  return (
    <main>
      <h1>Todos</h1>
      {todos.length === 0 ? (
        <p>No todos yet.</p>
      ) : (
        <ul>
          {todos.map(t => (
            <li key={t.id}>
              {t.title}
              <button aria-label={`Delete ${t.title}`} onClick={() => remove(t.id)}>×</button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
