import { createSpeechAtoms } from "@agent-board/app/calls/speechAtoms";

import { connectionAtomRuntime } from "../connection/runtime";

export const speech = createSpeechAtoms(connectionAtomRuntime);
