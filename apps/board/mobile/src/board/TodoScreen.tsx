import { BoardFrame } from "./BoardFrame";
import { TodoList } from "./TodoList";

export function TodoScreen() {
  return <BoardFrame>{(shown) => <TodoList key={shown.key} choice={shown} />}</BoardFrame>;
}
