
// Runs before PRE consumes the deep link. A Mac settings window may be reused.
;(() => {
  const panel = document.getElementById("right-panel");
  if (!panel) return;
  window.holonConnectionLook = name => {
    if (!["canopy","ghost","hadal","kintsugi","monolith","orrery","plain","relay","riso","strata","yako","yako-ii"].includes(name)) return;
    panel.dataset.holonLook = name;
  };
  const link = new URLSearchParams(location.search);
  if (link.get("open") === "connections") window.holonConnectionLook(link.get("holonLook"));
})();
