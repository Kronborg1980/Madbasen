package dk.kronborg.madbasen

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView

/** Shown by Health Connect: explains what MadBasen reads and why. */
class RationaleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val t = TextView(this).apply {
            setPadding(56, 96, 56, 56); textSize = 16f
            setTextColor(Color.WHITE); setBackgroundColor(Color.parseColor("#0b0d1a"))
            text = "MadBasen – sådan bruger vi dine sundhedsdata\n\n" +
                "MadBasen læser skridt, distance, aktive kalorier, puls, hvilepuls, søvn og træningspas fra Health Connect " +
                "(fx fra dit Galaxy Watch via Samsung Health).\n\n" +
                "Data vises kun i appen på din telefon, så du kan se din dag samlet ét sted, og bruges til dit kalorieregnskab og coachens råd. " +
                "MadBasen skriver aldrig til Health Connect, sælger eller deler aldrig dine data, og du kan til enhver tid fjerne adgangen i Health Connect-indstillingerne."
        }
        setContentView(ScrollView(this).apply { setBackgroundColor(Color.parseColor("#0b0d1a")); addView(t) })
    }
}
