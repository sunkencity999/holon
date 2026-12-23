package holon.engine

import kotlinx.serialization.json.JsonObject
import java.net.URI
import javax.net.ssl.HttpsURLConnection

/** The phone never receives a PRE credential. Only this adapter can use the sealed relay token. */
class PairedDeck(private val platform: Platform) {
    private val vault = platform.secrets
    private val key = "pair.v1"
    private fun current() = vault.get(key)?.let { parseJson(it).obj() }
    private fun origin(raw: String): String {
        val u = try { URI(raw.trim()) } catch (_: Exception) { throw Refused("Enter an HTTPS origin.") }
        if (u.scheme != "https" || u.host.isNullOrBlank() || u.userInfo != null || u.fragment != null || u.query != null ||
            u.path !in listOf("","/") || u.port > 65535) throw Refused("Use an HTTPS origin without a path or credentials.")
        return u.toASCIIString().removeSuffix("/")
    }
    fun request(input: JsonObject): JsonObject {
        if (!platform.unlocked()) throw Refused("Unlock first.")
        val action=input["action"].str()
        val device=current()
        if (action=="info") return json("host" to device?.get("host")?.str().orEmpty())
        if (action=="forget") { vault.set(key,null); return json("state" to "forgotten") }
        val pair=action=="pair"
        if (pair && device!=null) throw Refused("Forget the current pairing first.")
        val host=origin(if(pair) input["host"].str().orEmpty() else device?.get("host")?.str() ?: throw Refused("Pair a deck first."))
        val id=input["id"].str().orEmpty()
        val body=when(action) {
            "pair" -> json("code" to input["code"].str().orEmpty().trim().take(32))
            "revoke" -> json()
            "start","status","stop","push","pull" -> {
                if(!id.matches(Regex("[a-f0-9]{32}"))) throw Refused("Invalid receipt.")
                val text=input["text"].str().orEmpty()
                if(action in setOf("start","push") && (text.isBlank() || text.length>4000)) throw Refused("Select 1 to 4000 characters.")
                json("id" to id,"text" to if(action in setOf("start","push")) text else "")
            }
            else -> throw Refused("Unknown operation.")
        }
        val c=URI("$host/holon/v1/$action").toURL().openConnection() as HttpsURLConnection
        try {
            c.instanceFollowRedirects=false
            c.connectTimeout=8000
            c.readTimeout=if (pair) 60000 else 12000
            c.requestMethod="POST"
            c.doOutput=true
            c.setRequestProperty("Content-Type","application/json")
            if (!pair) c.setRequestProperty("Authorization","Bearer "+device?.get("key")?.str())
            if (!platform.unlocked()) throw Refused("Unlock first.")
            c.outputStream.use { it.write(body.compact().toByteArray()) }
            if(c.responseCode!=200) throw Refused("Pairing refused or revoked. Check the desktop.")
            val r=parseJson(c.inputStream.use { Recovery.read(it,65536) }.toString(Charsets.UTF_8)).obj()
            if(r==null || r["version"].int()!=1) throw Refused("Incompatible relay.")
            if(pair) {
                val secret=r["key"].str().orEmpty()
                if(!secret.matches(Regex("[a-f0-9]{64}")) || !platform.unlocked()) throw Refused("Pairing failed.")
                vault.set(key,json("key" to secret,"host" to host).compact())
                return json("host" to host)
            }
            if(action=="revoke") vault.set(key,null)
            else if(r["id"].str()!=id) throw Refused("Mismatched receipt.")
            return json("state" to r["state"].str().orEmpty(),"text" to r["text"].str().orEmpty().take(8000))
        } catch(e: Refused) { throw e }
        catch(_: Exception) { throw Refused("Outcome unknown. Reconnect and check the receipt.") }
        finally { c.disconnect() }
    }
}
