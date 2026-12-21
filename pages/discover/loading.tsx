import { Text, token, View } from "nsh";
import { backdropAccent, backdropMuted, cardTexture, corner, panelShadow } from "../../skin";

const PULSE = {
  animationName: "pulse",
  animationDuration: "1.4s",
  animationTimingFunction: "ease-in-out",
  animationIterationCount: "infinite",
} as const;

/** Three bouncing primary dots beside a pending label. */
export function LoadingLabel(props: { children: string; testID?: string; align?: "left" | "center" }) {
  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.children}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: props.align === "center" ? "center" : "flex-start",
        gap: 8,
        paddingVertical: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
        {[0, 1, 2].map((index) => (
          <View
            style={{
              width: 5,
              height: 5,
              borderRadius: corner(3),
              backgroundColor: backdropAccent(),
              animationName: "bounce",
              animationDuration: "1s",
              animationTimingFunction: "ease-in-out",
              animationIterationCount: "infinite",
              animationDelay: `${index * 150}ms`,
            }}
          />
        ))}
      </View>
      <Text style={{ fontSize: 12, color: backdropMuted() }}>{props.children}</Text>
    </View>
  );
}

/** Pulsing placeholder cards matching a discover hit's layout while results load. */
export function DiscoverHitSkeletonList(props: { count?: number }) {
  return (
    <View style={{ gap: 8 }}>
      {Array.from({ length: props.count ?? 5 }, (_, index) => (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            padding: 12,
            borderRadius: corner(14),
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            backgroundImage: cardTexture(),
            boxShadow: panelShadow(),
          }}
        >
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: corner(11),
              backgroundColor: token("secondary"),
              ...PULSE,
              animationDelay: `${index * 90}ms`,
            }}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
            <View
              style={{
                width: "34%",
                height: 13,
                borderRadius: corner(999),
                backgroundColor: token("secondary"),
                ...PULSE,
                animationDelay: `${index * 90}ms`,
              }}
            />
            <View
              style={{
                width: "62%",
                height: 10,
                borderRadius: corner(999),
                backgroundColor: token("muted"),
                ...PULSE,
                animationDelay: `${index * 90}ms`,
              }}
            />
          </View>
          <View
            style={{
              width: 78,
              height: 30,
              borderRadius: corner(10),
              backgroundColor: token("secondary"),
              ...PULSE,
              animationDelay: `${index * 90}ms`,
            }}
          />
        </View>
      ))}
    </View>
  );
}
