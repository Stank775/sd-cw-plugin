import streamDeck from "@elgato/streamdeck";

import { GridTriggerAction } from "./actions/grid-trigger.ts";
import { GridService } from "./lib/grid-service.ts";

streamDeck.logger.info("CharacterWorks Grid plugin starting.");

if (process.env.CWGRID_LOG_LEVEL === "debug") {
  streamDeck.logger.setLevel("debug");
}

const gridService = new GridService();
streamDeck.actions.registerAction(new GridTriggerAction(gridService));

void streamDeck
  .connect()
  .then(() => {
    streamDeck.logger.info("CharacterWorks Grid plugin connected.");
  })
  .catch((error: unknown) => {
    streamDeck.logger.error(`Could not connect to Stream Deck: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
