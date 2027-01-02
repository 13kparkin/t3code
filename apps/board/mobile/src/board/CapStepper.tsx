import { MIN_BUILDER_CAP } from "@agent-board/app/domain/builderCap";
import { Pressable, View } from "react-native";

import { AppText } from "../AppText";
import { styles } from "../styles";

/** One builder cap: how many run, and the most at once, which `-` and `+` change by one. */
export function CapStepper({
  label,
  count,
  cap,
  max,
  disabled,
  onStep,
}: {
  label: string;
  count: number;
  cap: number;
  max: number;
  disabled: boolean;
  onStep: (by: -1 | 1) => void;
}) {
  const steps = [
    { by: -1, sign: "−", verb: "Decrease", off: disabled || cap <= MIN_BUILDER_CAP },
    { by: 1, sign: "+", verb: "Increase", off: disabled || cap >= max },
  ] as const;
  const [less, more] = steps;
  const button = ({ by, sign, verb, off }: (typeof steps)[number]) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${verb} ${label}`}
      accessibilityState={{ disabled: off }}
      disabled={off}
      hitSlop={4}
      onPress={() => onStep(by)}
      style={[styles.stepButton, off && styles.disabled]}
    >
      <AppText style={styles.bold}>{sign}</AppText>
    </Pressable>
  );
  return (
    <View style={styles.cardRow} accessibilityLabel={`${label}: ${count} of ${cap}`}>
      <AppText style={count > cap ? styles.error : undefined}>{count} of</AppText>
      {button(less)}
      <AppText style={[styles.stepValue, styles.bold]} accessibilityLabel={`${label} ${cap}`}>
        {cap}
      </AppText>
      {button(more)}
    </View>
  );
}
