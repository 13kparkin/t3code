import { COLORS, PALETTE } from "@agent-board/app/theme/tokens";
import { Switch } from "react-native";

export function SettingSwitch({
  label,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <Switch
      accessibilityLabel={label}
      value={value}
      disabled={disabled}
      onValueChange={onChange}
      trackColor={{ false: COLORS.dot, true: PALETTE["sky-500"] }}
      thumbColor={COLORS.fg}
    />
  );
}
