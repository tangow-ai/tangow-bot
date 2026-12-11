import agent from "@tangow/avatars/characters/agent.webp";
import agentMini from "@tangow/avatars/characters/agent-mini.webp";
import atlas from "@tangow/avatars/characters/atlas.webp";
import atlasMini from "@tangow/avatars/characters/atlas-mini.webp";
import docteurDisquette from "@tangow/avatars/characters/docteur-disquette.webp";
import docteurDisquetteMini from "@tangow/avatars/characters/docteur-disquette-mini.webp";
import genie from "@tangow/avatars/characters/genie.webp";
import genieMini from "@tangow/avatars/characters/genie-mini.webp";
import ivy from "@tangow/avatars/characters/ivy.webp";
import ivyMini from "@tangow/avatars/characters/ivy-mini.webp";
import lotus from "@tangow/avatars/characters/lotus.webp";
import lotusMini from "@tangow/avatars/characters/lotus-mini.webp";
import mamie from "@tangow/avatars/characters/mamie.webp";
import mamieMini from "@tangow/avatars/characters/mamie-mini.webp";
import mariachi from "@tangow/avatars/characters/mariachi.webp";
import mariachiMini from "@tangow/avatars/characters/mariachi-mini.webp";
import moine from "@tangow/avatars/characters/moine.webp";
import moineMini from "@tangow/avatars/characters/moine-mini.webp";
import monstre from "@tangow/avatars/characters/monstre.webp";
import monstreMini from "@tangow/avatars/characters/monstre-mini.webp";
import parrain from "@tangow/avatars/characters/parrain.webp";
import parrainMini from "@tangow/avatars/characters/parrain-mini.webp";
import princesse from "@tangow/avatars/characters/princesse.webp";
import princesseMini from "@tangow/avatars/characters/princesse-mini.webp";
import punk from "@tangow/avatars/characters/punk.webp";
import punkMini from "@tangow/avatars/characters/punk-mini.webp";
import roi from "@tangow/avatars/characters/roi.webp";
import roiMini from "@tangow/avatars/characters/roi-mini.webp";
import saintDemon from "@tangow/avatars/characters/saint-demon.webp";
import saintDemonMini from "@tangow/avatars/characters/saint-demon-mini.webp";
import samourai from "@tangow/avatars/characters/samourai.webp";
import samouraiMini from "@tangow/avatars/characters/samourai-mini.webp";
import savant from "@tangow/avatars/characters/savant.webp";
import savantMini from "@tangow/avatars/characters/savant-mini.webp";
import scout from "@tangow/avatars/characters/scout.webp";
import scoutMini from "@tangow/avatars/characters/scout-mini.webp";
import sorciere from "@tangow/avatars/characters/sorciere.webp";
import sorciereMini from "@tangow/avatars/characters/sorciere-mini.webp";
import toutankit from "@tangow/avatars/characters/toutankit.webp";
import toutankitMini from "@tangow/avatars/characters/toutankit-mini.webp";
import viking from "@tangow/avatars/characters/viking.webp";
import vikingMini from "@tangow/avatars/characters/viking-mini.webp";
import type { AvatarCharacterId, FaceState } from "@tangow/contracts";
import { CLAY_MINI_MAX_SIZE, characterById, cropForSize } from "@tangow/contracts";
import { BODIES, useClayBody } from "./clay-body.js";
import { ClayFace } from "./clay-face.js";
import { faceFor } from "./clay-face-data.js";
import { cn } from "./lib/utils.js";
import "./styles.css";

const IMAGES: Record<AvatarCharacterId, { full: string; mini: string }> = {
  scout: { full: scout, mini: scoutMini },
  atlas: { full: atlas, mini: atlasMini },
  ivy: { full: ivy, mini: ivyMini },
  "saint-demon": { full: saintDemon, mini: saintDemonMini },
  sorciere: { full: sorciere, mini: sorciereMini },
  roi: { full: roi, mini: roiMini },
  mariachi: { full: mariachi, mini: mariachiMini },
  viking: { full: viking, mini: vikingMini },
  monstre: { full: monstre, mini: monstreMini },
  toutankit: { full: toutankit, mini: toutankitMini },
  "docteur-disquette": { full: docteurDisquette, mini: docteurDisquetteMini },
  parrain: { full: parrain, mini: parrainMini },
  agent: { full: agent, mini: agentMini },
  lotus: { full: lotus, mini: lotusMini },
  genie: { full: genie, mini: genieMini },
  savant: { full: savant, mini: savantMini },
  princesse: { full: princesse, mini: princesseMini },
  samourai: { full: samourai, mini: samouraiMini },
  punk: { full: punk, mini: punkMini },
  moine: { full: moine, mini: moineMini },
  mamie: { full: mamie, mini: mamieMini },
};

/**
 * A clay character in a round disc: the still image, or with a `face` the body with its face
 * drawn live, once the body is decoded. At 20 px and below it is always the simplified still.
 */
export function ClayAvatar({
  character,
  size,
  isWorking,
  face = null,
  className,
}: {
  character: string | null;
  size: number;
  isWorking: boolean;
  face?: FaceState | null;
  className?: string;
}) {
  const { id, crops } = characterById(character);
  const crop = crops[cropForSize(size)];
  const mini = size <= CLAY_MINI_MAX_SIZE;
  const body = BODIES[id];
  const bodyReady = useClayBody(body, face !== null && !mini);
  return (
    <div
      className={cn(
        "tangow-bot-avatar tangow-clay-avatar relative flex-none rounded-full select-none",
        className,
      )}
      data-working={isWorking}
      style={{ width: size, height: size }}
    >
      <div className="relative size-full overflow-hidden rounded-full bg-muted">
        {face && bodyReady ? (
          <ClayFace face={faceFor(id)} body={body} crop={crop} state={face} />
        ) : (
          <img
            src={IMAGES[id][mini ? "mini" : "full"]}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="absolute max-w-none"
            style={{
              width: `${(1024 / crop.side) * 100}%`,
              left: `${(-crop.x / crop.side) * 100}%`,
              top: `${(-crop.y / crop.side) * 100}%`,
            }}
          />
        )}
      </div>
    </div>
  );
}
