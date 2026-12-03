import { type NavigationProp, useNavigation } from "@react-navigation/native";
import { ScrollView } from "react-native";

import { styles } from "../styles";
import { BoardScan } from "./BoardScan";
import { ProjectBoards } from "./ProjectBoards";

export function ProjectsScreen() {
  const navigation = useNavigation<NavigationProp<{ Running: undefined }>>();
  return (
    <BoardScan>
      <ScrollView style={styles.readable} contentContainerStyle={styles.body}>
        <ProjectBoards navigation={navigation} />
      </ScrollView>
    </BoardScan>
  );
}
