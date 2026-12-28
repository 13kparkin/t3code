import { COLORS } from "@agent-board/app/theme/tokens";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { isProviderDriverKind } from "@t3tools/contracts/providerInstance";
import Svg, { Path } from "react-native-svg";

import { AppText } from "../AppText";
import { IconRoles } from "../icons";
import { styles } from "../styles";

export function ProviderGlyph({ driver }: { driver: string | null }) {
  if (driver === "claudeAgent") {
    return (
      <AppText aria-hidden style={styles.claudeGlyph}>
        ✳
      </AppText>
    );
  }
  const icon =
    driver !== null && isProviderDriverKind(driver) ? providerClients.get(driver)?.icon : undefined;
  if (icon === undefined) return <IconRoles size={14} color={COLORS.muted} />;
  return (
    <Svg width={14} height={14} viewBox={icon.viewBox} accessibilityElementsHidden>
      {icon.paths.map((path) => (
        <Path
          key={path.d}
          d={path.d}
          fillRule={path.fillRule}
          fill={(path.fill ?? icon.fill).dark}
        />
      ))}
    </Svg>
  );
}
