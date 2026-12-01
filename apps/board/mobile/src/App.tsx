import { NavigationContainer } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { StatusBar } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { engineStatusAtom } from "./connection/engine";
import { PairScreen } from "./connection/PairScreen";
import { navigationRef, notificationRoutingAtom } from "./notifications/routing";
import { LoadingScreen } from "./shell/LoadingScreen";
import { Tabs } from "./shell/Tabs";
import { navTheme, styles } from "./styles";

export default function App() {
  const status = useAtomValue(engineStatusAtom).kind;
  useAtomValue(notificationRoutingAtom);
  return (
    <SafeAreaProvider style={styles.sheet}>
      <StatusBar barStyle="light-content" />
      <NavigationContainer ref={navigationRef} theme={navTheme}>
        <SafeAreaView edges={["top"]} style={styles.sheet}>
          {status === "unpaired" ? (
            <PairScreen />
          ) : status === "loading" ? (
            <LoadingScreen text="Connecting to your PC" />
          ) : (
            <Tabs />
          )}
        </SafeAreaView>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
