import type { Literal } from "mdast";

declare module "mdast" {
  interface InlineMath extends Literal {
    type: "inlineMath";
  }

  interface PhrasingContentMap {
    inlineMath: InlineMath;
  }

  interface RootContentMap {
    inlineMath: InlineMath;
  }
}
