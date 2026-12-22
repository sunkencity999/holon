// Exercise the Kotlin screen tool at the exact point that a target is highlighted.
// In-memory fake only. No Android, model, screen access or device input.
import holon.engine.*;
import java.util.List;
import kotlin.Pair;
import kotlinx.serialization.json.JsonObject;

public class DispatchProbe implements Hands {
    private final Abort stop = new Abort();
    private boolean touched, marked;
    private final String event;
    private int calls;
    DispatchProbe(String event) { this.event = event; }

    public String unavailable() { return null; }
    public UiScreen look() {
        var button = new UiNode("button", "Details", "", "", UiNode.CLICK,
            new Box(10, 10, 170, 70), List.of(), null);
        return new UiScreen("Fixture", "org.example.fixture", "Home", 360, 740, List.of(button), false, false);
    }
    public boolean taken() { return touched; }
    public void mark(Box target, String words, long ms) {
        marked = true;
        if (event.equals("stop")) stop.fire();
        if (event.equals("takeover")) touched = true;
    }
    public boolean act(UiNode node, String what, String text) { calls++; return true; }
    public boolean touch(List<Pair<Integer, Integer>> points, long ms) { calls++; return true; }
    public List<String> getKeys() { return List.of(); }
    public boolean press(String key) { throw new AssertionError(key); }
    public String open(String name) { throw new AssertionError(name); }
    private boolean run() {
        var tool = ScreenKt.screenTool(this);
        var context = new ToolContext(stop, "session", why -> false, "turn", 100L);
        tool.run((JsonObject) JsonKt.parseJson("{\"action\":\"see\"}"), context);
        tool.run((JsonObject) JsonKt.parseJson("{\"action\":\"tap\",\"on\":\"Details\"}"), context);
        if (!marked) throw new AssertionError("Fixture did not reach the highlight");
        System.out.println(event + " at highlight, synthetic dispatch count = " + calls);
        return calls == (event.equals("control") ? 1 : 0);
    }
    public static void main(String[] args) {
        boolean ok = true;
        for (String event : List.of("control", "stop", "takeover")) ok &= new DispatchProbe(event).run();
        if (!ok && List.of(args).contains("--gate")) System.exit(1);
    }
}
