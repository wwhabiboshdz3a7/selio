import { useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Card, Segmented, Switch, feedbackSoundEnabled, setFeedbackSound } from "@selio/ui";
import { useTheme, type ThemePreference } from "../../../lib/theme";

/** Paramètres › Apparence : le thème et le son de validation, mémorisés sur cet appareil. */
export default function Appearance() {
  const { preference, setPreference } = useTheme();
  const [sound, setSound] = useState(feedbackSoundEnabled);
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="text-md font-semibold">Thème</h2>
        <p className="mt-1 text-sm text-text-muted">Clair, sombre, ou celui de votre appareil. Mémorisé sur cet appareil.</p>
        <div className="mt-3">
          <Segmented<ThemePreference>
            ariaLabel="Thème"
            value={preference}
            onChange={setPreference}
            items={[
              { value: "light", label: <span className="inline-flex items-center gap-1.5"><Sun className="size-4" aria-hidden />Clair</span> },
              { value: "dark", label: <span className="inline-flex items-center gap-1.5"><Moon className="size-4" aria-hidden />Sombre</span> },
              { value: "system", label: <span className="inline-flex items-center gap-1.5"><Monitor className="size-4" aria-hidden />Système</span> },
            ]}
          />
        </div>
      </Card>
      <Card>
        <Switch
          label="Son de validation"
          description="Un petit « tink » quand vous validez (interrupteur, publication). Sur téléphone, une légère vibration."
          checked={sound}
          onChange={(v) => {
            setFeedbackSound(v);
            setSound(v);
          }}
        />
      </Card>
    </div>
  );
}
