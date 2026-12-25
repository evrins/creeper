import { Text, View } from "nsh";
import { Skeleton } from "shadcn-nsh";
import { backdropMuted } from "../../skin";
import { Spinner } from "../../ui";

/** A pending label with shadcn-nsh's spinner. */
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
      <Spinner label={props.children} size="small" />
      <Text style={{ fontSize: 12, color: backdropMuted() }}>{props.children}</Text>
    </View>
  );
}

/** Pulsing placeholder rows matching a discover hit's layout while results load. */
export function DiscoverHitSkeletonList(props: { count?: number }) {
  return (
    <View style={{ gap: 8 }}>
      {Array.from({ length: props.count ?? 5 }, () => (
        <Skeleton accessibilityLabel="正在加载内容" style={{ width: "100%", height: 76, borderRadius: 12 }} />
      ))}
    </View>
  );
}
