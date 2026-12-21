import { Image, Text, token, View } from "nsh";
import { formatModSize, type ModEntry } from "../../minecraft";
import { backdropInk, backdropMuted, cardTexture, corner, panelShadow } from "../../skin";
import { Badge, CreeperFace, Dot, formatDay } from "../../ui";

export function ModRow(props: {
  mod: ModEntry;
  busy: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onOpenPage: () => void;
}) {
  return (
    <View
      testID={`mod:${props.mod.name}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: corner(12),
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("card"),
        backgroundImage: cardTexture(),
        boxShadow: panelShadow(),
        opacity: props.busy ? 0.5 : 1,
      }}
    >
      {props.mod.iconUrl ? (
        <Image
          src={props.mod.iconUrl}
          style={{ width: 40, height: 40, borderRadius: corner(9), backgroundColor: token("secondary"), opacity: props.mod.enabled ? 1 : 0.55 }}
        />
      ) : (
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: corner(9),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: props.mod.enabled ? token("secondary") : token("muted"),
            opacity: props.mod.enabled ? 1 : 0.55,
          }}
        >
          <CreeperFace size={30} />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ fontSize: 13, fontWeight: 600, color: token("foreground"), numberOfLines: 1 }}>{props.mod.title}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Dot color={props.mod.enabled ? token("primary") : token("muted-foreground")} />
          <Text style={{ fontSize: 10, fontWeight: 600, color: props.mod.enabled ? token("primary") : token("muted-foreground") }}>
            {props.mod.enabled ? "已启用" : "已禁用"}
          </Text>
          {props.mod.version ? (
            <Text style={{ fontSize: 10, color: token("muted-foreground"), flexShrink: 1, numberOfLines: 1 }}>{`· 版本 ${props.mod.version}`}</Text>
          ) : null}
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{`· ${formatModSize(props.mod.size)}`}</Text>
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{`· ${formatDay(props.mod.modifiedMs)}`}</Text>
        </View>
      </View>
      {props.mod.homepageUrl ? (
        <View
          testID={`mod-page:${props.mod.name}`}
          role="link"
          accessibilityLabel={`打开模组 ${props.mod.title} 的页面`}
          onPress={props.onOpenPage}
          hoverStyle={{ backgroundColor: token("muted") }}
          style={{ height: 30, paddingHorizontal: 9, borderRadius: corner(8), alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>页面</Text>
        </View>
      ) : null}
      <View
        testID={`mod-toggle:${props.mod.name}`}
        role="button"
        accessibilityLabel={`${props.mod.enabled ? "禁用" : "启用"}模组 ${props.mod.title}`}
        accessibilityState={{ disabled: props.busy }}
        onPress={props.onToggle}
        hoverStyle={props.busy ? undefined : { backgroundColor: token("muted") }}
        style={{
          height: 30,
          paddingHorizontal: 11,
          borderRadius: corner(8),
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: token("border"),
          backgroundColor: token("background"),
        }}
      >
        <Text style={{ fontSize: 11, fontWeight: 600, color: token("foreground") }}>{props.mod.enabled ? "禁用" : "启用"}</Text>
      </View>
      <View
        testID={`mod-remove:${props.mod.name}`}
        role="button"
        accessibilityLabel={`移除模组 ${props.mod.title}`}
        accessibilityState={{ disabled: props.busy }}
        onPress={props.onRemove}
        hoverStyle={props.busy ? undefined : { backgroundColor: token("muted") }}
        style={{ height: 30, paddingHorizontal: 9, borderRadius: corner(8), alignItems: "center", justifyContent: "center" }}
      >
        <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
      </View>
    </View>
  );
}

export function ModGroup(props: {
  title: string;
  count: number;
  hint: string;
  testID: string;
  updateTestID: string;
  updateLabel: string;
  busyLabel: string;
  canUpdate: boolean;
  busy: boolean;
  emptyText: string;
  pending: string | null;
  mods: ModEntry[];
  onUpdate: () => void;
  onToggle: (entry: ModEntry) => void;
  onRemove: (entry: ModEntry) => void;
  onOpenPage: (entry: ModEntry) => void;
}) {
  return (
    <View testID={props.testID} style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ fontSize: 13, fontWeight: 700, color: backdropInk() }}>{props.title}</Text>
        <Badge>{`${props.count} 个`}</Badge>
        <Text style={{ flex: 1, minWidth: 0, fontSize: 10, color: backdropMuted(), numberOfLines: 1 }}>
          {props.hint}
        </Text>
        {props.canUpdate ? (
          <View
            testID={props.updateTestID}
            role="button"
            accessibilityLabel={props.updateLabel}
            accessibilityState={{ disabled: props.busy }}
            onPress={props.onUpdate}
            hoverStyle={props.busy ? undefined : { backgroundColor: token("muted") }}
            style={{
              height: 30,
              paddingHorizontal: 12,
              borderRadius: corner(8),
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: token("border"),
              backgroundColor: token("background"),
              opacity: props.busy ? 0.55 : 1,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: 600, color: token("primary") }}>
              {props.busy ? props.busyLabel : props.updateLabel}
            </Text>
          </View>
        ) : null}
      </View>
      {props.mods.length === 0 ? (
        <Text style={{ paddingVertical: 6, fontSize: 11, color: backdropMuted() }}>{props.emptyText}</Text>
      ) : (
        props.mods.map((entry) => (
          <ModRow
            mod={entry}
            busy={props.pending === entry.name}
            onToggle={() => props.onToggle(entry)}
            onRemove={() => props.onRemove(entry)}
            onOpenPage={() => props.onOpenPage(entry)}
          />
        ))
      )}
    </View>
  );
}
