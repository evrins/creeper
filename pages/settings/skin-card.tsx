import { Text, token, View, type BoxShadowLayer } from "nsh";
import { corner, selectedFill, SKINS, type Skin } from "../../skin";
import { Card } from "../../ui";

type Preview = {
  radius: (points: number) => number;
  border: string;
  canvas: string;
  bevel?: BoxShadowLayer[];
  accent: string;
  ink: string;
  muted: string;
};

const PREVIEWS: Record<Skin, Preview> = {
  classic: {
    radius: (points) => points,
    border: "#dde2d6",
    canvas: "#f6f7f2",
    accent: "#2f7d3a",
    ink: "#182016",
    muted: "#68705f",
  },
  minecraft: {
    radius: () => 0,
    border: "#1f1f1f",
    canvas: "#c6c6c6",
    bevel: [
      { x: 2, y: 2, blur: 0, color: "#ffffffb3", inset: true },
      { x: -2, y: -2, blur: 0, color: "#4a4a4aa6", inset: true },
    ],
    accent: "#3f7a24",
    ink: "#1f1f1f",
    muted: "#5a5a5a",
  },
  jolicraft: {
    radius: (points) => Math.min(points, 2),
    border: "#302111",
    canvas: "#ece5d2",
    bevel: [
      { x: 1, y: 1, blur: 0, color: "#f8f1dfcc", inset: true },
      { x: -1, y: -1, blur: 0, color: "#b09a76cc", inset: true },
      { x: 0, y: 2, blur: 3, color: "#0000002e" },
    ],
    accent: "#5d7f35",
    ink: "#2c2114",
    muted: "#6f5b3d",
  },
};

function SkinPreview(props: { skin: Skin }) {
  const preview = PREVIEWS[props.skin];
  const radius = preview.radius;
  return (
    <View
      style={{
        height: 58,
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        padding: 9,
        borderRadius: radius(9),
        borderWidth: 1,
        borderColor: preview.border,
        backgroundColor: preview.canvas,
        boxShadow: preview.bevel,
      }}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: radius(7),
          backgroundColor: preview.accent,
        }}
      />
      <View style={{ flex: 1, gap: 5 }}>
        <View
          style={{
            width: "64%",
            height: 6,
            borderRadius: radius(999),
            backgroundColor: preview.ink,
          }}
        />
        <View
          style={{
            width: "42%",
            height: 5,
            borderRadius: radius(999),
            backgroundColor: preview.muted,
          }}
        />
      </View>
      <View
        style={{
          width: 34,
          height: 20,
          borderRadius: radius(6),
          backgroundColor: preview.accent,
        }}
      />
    </View>
  );
}

export function SkinCard(props: { skin: Skin; onSkin: (skin: Skin) => void }) {
  return (
    <Card
      testID="skin-card"
      title="皮肤"
      body="切换界面的外观，立即生效并自动保存。"
      style={{ maxWidth: 620 }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {SKINS.map((entry) => {
          const current = entry.id === props.skin;
          return (
            <View
              testID={`skin:${entry.id}`}
              role="button"
              accessibilityLabel={`皮肤 ${entry.name}`}
              accessibilityState={{ selected: current }}
              onPress={() => props.onSkin(entry.id)}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                flex: 1,
                minWidth: 170,
                gap: 9,
                padding: 12,
                borderRadius: corner(10),
                borderWidth: 1,
                borderColor: current ? token("primary") : token("border"),
                backgroundColor: current ? selectedFill() : token("card"),
              }}
            >
              <SkinPreview skin={entry.id} />
              <View style={{ gap: 2 }}>
                <Text style={{ fontSize: 12, fontWeight: 700, color: token("foreground") }}>{entry.name}</Text>
                <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{entry.detail}</Text>
              </View>
            </View>
          );
        })}
      </View>
    </Card>
  );
}
