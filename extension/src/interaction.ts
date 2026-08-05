import type {
  CommandAckPayload,
  CommentDeliveryMode,
  PiInteractionCommand,
} from "./protocol.js";

export interface InteractionActions {
  isIdle: () => boolean;
  sendUserMessage: (
    text: string,
    options?: { deliverAs: "steer" | "followUp" },
  ) => void;
  abort: () => void;
}

/**
 * Applies only the explicitly allowlisted mobile interactions through Pi's own APIs.
 * Transcript and run-state changes continue to arrive through Pi lifecycle events.
 */
export function executeInteractionCommand(
  command: PiInteractionCommand,
  actions: InteractionActions,
): CommandAckPayload {
  if (command.type === "run.abort") {
    if (actions.isIdle()) {
      return {
        commandType: command.type,
        status: "rejected",
        message: "There is no active run to stop.",
      };
    }

    actions.abort();
    return {
      commandType: command.type,
      status: "accepted",
      message: "Stop requested.",
    };
  }

  const idle = actions.isIdle();
  const delivery = resolveDelivery(command.payload.mode, idle);
  if (delivery) actions.sendUserMessage(command.payload.text, { deliverAs: delivery });
  else actions.sendUserMessage(command.payload.text);

  return {
    commandType: command.type,
    status: "accepted",
    message:
      delivery === "followUp"
        ? "Follow-up comment queued."
        : delivery === "steer"
          ? "Steering comment queued."
          : "Comment sent.",
  };
}

function resolveDelivery(
  mode: CommentDeliveryMode,
  idle: boolean,
): "steer" | "followUp" | undefined {
  if (idle) return undefined;
  return mode === "followUp" ? "followUp" : "steer";
}
