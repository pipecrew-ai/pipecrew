import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from './App.jsx';

const fakeApi = todos => ({
  listTodos: async () => todos,
  deleteTodo: async () => {},
});

describe('App', () => {
  it('shows the empty state', async () => {
    render(<App api={fakeApi([])} />);
    expect(await screen.findByText('No todos yet.')).toBeTruthy();
  });

  it('lists todos and deletes one', async () => {
    render(<App api={fakeApi([{ id: 1, title: 'buy milk', done: false }])} />);
    expect(await screen.findByText('buy milk')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Delete buy milk'));
    await waitFor(() => expect(screen.queryByText('buy milk')).toBeNull());
  });
});
