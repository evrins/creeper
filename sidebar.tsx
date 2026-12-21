import { Scroll, Text, token, View } from "nsh";
import { Icon } from "nsh-icon";
import { Compass, Settings } from "nsh-icon-lucide";
import type { Instance } from "./minecraft";
import { activeSkin, backdropAccent, backdropDanger, corner, sidebarMuted, sidebarTexture } from "./skin";
import { CreeperFace, WoodTileBackground } from "./ui";

function InstanceRow(props: {
  instance: Instance;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <View
      testID={`instance:${props.instance.folder}`}
      role="button"
      accessibilityLabel={`实例 ${props.instance.name}`}
      accessibilityState={{ selected: props.active }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: props.active ? token("sidebar-accent") : "#f4ecd114" }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 11,
        paddingVertical: 11,
        paddingHorizontal: 14,
        marginHorizontal: 8,
        borderRadius: corner(10),
        backgroundColor: props.active ? token("sidebar-accent") : "transparent",
      }}
    >
      <CreeperFace size={props.active ? 28 : 24} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: props.active ? token("sidebar-accent-foreground") : token("sidebar-foreground"),
          }}
        >
          {props.instance.name}
        </Text>
        <Text style={{ fontSize: 11, color: props.active ? "#e6e0c4" : sidebarMuted() }}>
          {`${props.instance.gameVersion} · ${props.instance.mods} 个模组`}
        </Text>
      </View>
      {props.active ? <View style={{ width: 3, height: 16, borderRadius: corner(2), backgroundColor: token("sidebar-accent-foreground") }} /> : null}
    </View>
  );
}

export type Page = "launch" | "install" | "settings" | "discover" | "instance-settings";

export function Sidebar(props: {
  instances: Instance[];
  selected: number;
  onSelect: (index: number) => void;
  loading: boolean;
  error: string | null;
  page: Page;
  onSettings: () => void;
  onDiscover: () => void;
  onInstall: () => void;
}) {
  const installOpen = () => props.page === "install";
  const discoverOpen = () => props.page === "discover";
  const settingsOpen = () => props.page === "settings";
  return (
    <View
      testID="sidebar"
      style={{
        width: 252,
        backgroundColor: token("sidebar"),
        backgroundImage: sidebarTexture(),
        borderRightWidth: 1,
        borderColor: token("sidebar-border"),
        position: "relative",
        zIndex: 1,
      }}
    >
      {activeSkin() === "jolicraft" ? <WoodTileBackground shade={0.3} style={{ zIndex: -1 }} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 18, paddingVertical: 18 }}>
        <CreeperFace size={30} />
        <View style={{ gap: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: 700, color: token("sidebar-accent-foreground") }}>Creeper</Text>
          <Text style={{ fontSize: 10, fontWeight: 600, color: sidebarMuted() }}>MINECRAFT LAUNCHER</Text>
        </View>
      </View>
      <View style={{ height: 1, backgroundColor: token("sidebar-border") }} />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingTop: 18, paddingBottom: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: 700, color: sidebarMuted() }}>实例</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 11, color: sidebarMuted() }}>{props.instances.length > 0 ? `${props.instances.length}` : ""}</Text>
          <View
            testID="install"
            role="button"
            accessibilityLabel="安装游戏实例"
            accessibilityState={{ selected: installOpen() }}
            onPress={props.onInstall}
            hoverStyle={{ backgroundColor: "#f4ecd114" }}
            style={{
              width: 20,
              height: 20,
              borderRadius: corner(6),
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: installOpen() ? token("secondary") : "transparent",
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: 700, color: backdropAccent() }}>+</Text>
          </View>
        </View>
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ paddingBottom: 10, gap: 1 }}>
        {props.loading ? (
          <Text style={{ paddingHorizontal: 18, paddingVertical: 12, fontSize: 12, color: sidebarMuted() }}>正在读取实例…</Text>
        ) : props.error ? (
          <Text style={{ paddingHorizontal: 18, paddingVertical: 12, fontSize: 12, color: backdropDanger() }}>{props.error}</Text>
        ) : props.instances.length === 0 ? (
          <View style={{ paddingHorizontal: 18, paddingVertical: 12, gap: 8 }}>
            <Text style={{ fontSize: 12, color: sidebarMuted() }}>未找到游戏实例</Text>
            <View
              testID="install-first"
              role="button"
              accessibilityLabel="安装游戏实例"
              onPress={props.onInstall}
              hoverStyle={{ backgroundColor: token("sidebar-accent") }}
              style={{
                height: 30,
                borderRadius: corner(8),
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: token("sidebar-border"),
                backgroundColor: token("sidebar"),
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: 600, color: token("sidebar-foreground") }}>安装游戏实例</Text>
            </View>
          </View>
        ) : (
          props.instances.map((instance, index) => (
            <InstanceRow
              instance={instance}
              active={index === props.selected}
              onPress={() => props.onSelect(index)}
            />
          ))
        )}
      </Scroll>
      <View style={{ padding: 8, gap: 2, borderTopWidth: 1, borderColor: token("sidebar-border") }}>
        <View
          testID="discover"
          role="button"
          accessibilityLabel="发现"
          accessibilityState={{ selected: discoverOpen() }}
          onPress={props.onDiscover}
          hoverStyle={{ backgroundColor: discoverOpen() ? token("sidebar-accent") : "#f4ecd114" }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingVertical: 10,
            paddingHorizontal: 14,
            borderRadius: corner(10),
            backgroundColor: discoverOpen() ? token("sidebar-accent") : "transparent",
          }}
        >
          <View
            style={{
              width: 18,
              height: 18,
              borderRadius: corner(5),
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: token("secondary"),
            }}
          >
            <Icon icon={Compass} size={14} class="text-primary" />
          </View>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: discoverOpen() ? token("sidebar-accent-foreground") : token("sidebar-foreground") }}>发现</Text>
          {discoverOpen() ? <View style={{ width: 3, height: 16, borderRadius: corner(2), backgroundColor: token("sidebar-accent-foreground") }} /> : null}
        </View>
        <View
          testID="settings"
          role="button"
          accessibilityLabel="设置"
          accessibilityState={{ selected: settingsOpen() }}
          onPress={props.onSettings}
          hoverStyle={{ backgroundColor: settingsOpen() ? token("sidebar-accent") : "#f4ecd114" }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingVertical: 10,
            paddingHorizontal: 14,
            borderRadius: corner(10),
            backgroundColor: settingsOpen() ? token("sidebar-accent") : "transparent",
          }}
        >
          <View
            style={{
              width: 18,
              height: 18,
              borderRadius: corner(5),
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: token("secondary"),
            }}
          >
            <Icon icon={Settings} size={14} class="text-primary" />
          </View>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: settingsOpen() ? token("sidebar-accent-foreground") : token("sidebar-foreground") }}>设置</Text>
          {settingsOpen() ? <View style={{ width: 3, height: 16, borderRadius: corner(2), backgroundColor: token("sidebar-accent-foreground") }} /> : null}
        </View>
      </View>
      <View style={{ gap: 4, paddingHorizontal: 16, paddingBottom: 14 }}>
        <Text style={{ fontSize: 11, color: sidebarMuted() }}>离线与微软账号</Text>
        <Text style={{ fontSize: 10, color: sidebarMuted() }}>从多个游戏目录读取 versions、libraries 和 assets</Text>
      </View>
    </View>
  );
}
