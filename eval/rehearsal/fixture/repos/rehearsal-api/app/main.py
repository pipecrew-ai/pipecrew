"""Todo API — the rehearsal practice service. In-memory store; ids are integers (ADR-001)."""
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI(title="Todo API", version="1.0.0")


class TodoIn(BaseModel):
    title: str


class Todo(BaseModel):
    id: int
    title: str
    done: bool = False


_todos: dict[int, Todo] = {}
_next_id = 1


def reset() -> None:
    """Test helper: empty the store."""
    global _next_id
    _todos.clear()
    _next_id = 1


@app.get("/todos", response_model=list[Todo])
def list_todos() -> list[Todo]:
    return list(_todos.values())


@app.post("/todos", response_model=Todo, status_code=201)
def create_todo(body: TodoIn) -> Todo:
    global _next_id
    if not body.title.strip():
        raise HTTPException(status_code=400, detail="title must not be empty")
    todo = Todo(id=_next_id, title=body.title.strip())
    _todos[todo.id] = todo
    _next_id += 1
    return todo


@app.delete("/todos/{todo_id}", status_code=204)
def delete_todo(todo_id: int) -> None:
    if todo_id not in _todos:
        raise HTTPException(status_code=404, detail="todo not found")
    del _todos[todo_id]
