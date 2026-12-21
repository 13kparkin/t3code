import { BoardFrame } from "../board/BoardFrame";
import { BrowserPane } from "./BrowserPane";

export function BrowserScreen() {
  return <BoardFrame>{(shown) => <BrowserPane key={shown.key} choice={shown} />}</BoardFrame>;
}
