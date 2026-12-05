from fastapi.testclient import TestClient

from app import main

client = TestClient(main.app)


def setup_function():
    main.reset()


def test_create_and_list():
    r = client.post("/todos", json={"title": "buy milk"})
    assert r.status_code == 201
    assert r.json() == {"id": 1, "title": "buy milk", "done": False}
    assert client.get("/todos").json() == [{"id": 1, "title": "buy milk", "done": False}]


def test_empty_title_rejected():
    assert client.post("/todos", json={"title": "  "}).status_code == 400


def test_delete():
    client.post("/todos", json={"title": "a"})
    assert client.delete("/todos/1").status_code == 204
    assert client.get("/todos").json() == []


def test_delete_unknown_is_404():
    assert client.delete("/todos/99").status_code == 404
