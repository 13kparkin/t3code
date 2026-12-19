import { CommitTextInputField, type CommitTextInputProps } from "./CommitTextInputField";

/** Text field that holds its own draft and commits only on blur/end-editing or unmount. */
export function CommitTextInput(props: CommitTextInputProps) {
  return <CommitTextInputField key={props.value} {...props} />;
}
