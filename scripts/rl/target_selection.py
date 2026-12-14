"""Target-head selection, supervision and recording for multiplayer pending actions."""

import random

import numpy as np

from .cards import CARD_NAMES, CARD_DEF, PURPLE
from .game_env import MachikoroEnv, PHASE_PENDING


def _argmax_masked_logits(logits, mask):
    valid = np.where(np.asarray(mask) > 0)[0]
    if len(valid) == 0:
        return None
    best = valid[0]
    best_score = float(logits[best])
    for index in valid[1:]:
        score = float(logits[index])
        if score > best_score:
            best = index
            best_score = score
    return int(best)


def masked_probabilities(logits, mask):
    """Normalize only eligible logits. A masked high score must not erase all candidates."""
    valid = np.asarray(mask) > 0
    probs = np.zeros(valid.shape, dtype=np.float64)
    if valid.any():
        scores = np.asarray(logits, dtype=np.float64)[valid]
        weights = np.exp(scores - scores.max())
        probs[valid] = weights / weights.sum()
    return probs


def _sample_masked_logits(logits, mask):
    probs = masked_probabilities(logits, mask)
    if not probs.any():
        return None
    return int(np.random.choice(len(probs), p=probs))


def _pending_target_kind(env: MachikoroEnv):
    if env.phase != PHASE_PENDING or len(env.players) <= 2:
        return None
    kind = env._pending_target_kind()
    return "bc" if kind == "business" else kind


def _target_slot_mask(env: MachikoroEnv, target_slots: int, kind: str) -> np.ndarray:
    mask = np.zeros(int(target_slots or 0), dtype=np.float32)
    slots = env._target_opponent_slots()
    for slot_index, player_index in enumerate(slots[:len(mask)]):
        player = env.players[player_index]
        if kind == "tv":
            if player.coins > 0:
                mask[slot_index] = 1.0
        elif kind == "bc":
            for name in CARD_NAMES:
                if CARD_DEF[name].color == PURPLE:
                    continue
                if player.cards.get(name, 0) > 0:
                    mask[slot_index] = 1.0
                    break
        elif kind == "mover":
            mask[slot_index] = 1.0
    return mask


def _apply_pending_target_choice(env: MachikoroEnv, net, state: np.ndarray, epsilon: float = 0.0, greedy: bool = False):
    env.set_pending_target_index(None)
    kind = _pending_target_kind(env)
    if kind is None:
        return
    target_slots = int(getattr(net, "target_slots", 0) or 0)
    if target_slots <= 0:
        return
    target_head = {
        "tv": getattr(net, "tv_target_head", None),
        "bc": getattr(net, "bc_target_head", None),
        "mover": getattr(net, "mover_target_head", None),
    }.get(kind)
    if target_head is None:
        return
    target_mask = _target_slot_mask(env, target_slots, kind)
    valid = np.where(target_mask > 0)[0]
    if len(valid) == 0:
        return
    try:
        _, _, target_logits = net.forward_target_details(state, kind)
    except (AttributeError, ValueError):
        return
    if not greedy and epsilon > 0 and random.random() < epsilon:
        env.set_pending_target_slot(int(random.choice(valid)))
        return
    if greedy:
        slot_index = _argmax_masked_logits(target_logits, target_mask)
    else:
        slot_index = _sample_masked_logits(target_logits, target_mask)
    if slot_index is None:
        return
    env.set_pending_target_slot(int(slot_index))


def _capture_pending_target(env: MachikoroEnv, net):
    kind = _pending_target_kind(env)
    target_slots = int(getattr(net, "target_slots", 0) or 0)
    if kind is None or target_slots <= 0:
        return None, None, np.zeros(target_slots, dtype=np.float32)
    target_mask = _target_slot_mask(env, target_slots, kind)
    if env.pending_target_index is None:
        return kind, None, target_mask
    slots = env._target_opponent_slots()
    try:
        slot_index = slots.index(env.pending_target_index)
    except ValueError:
        slot_index = None
    return kind, slot_index, target_mask


def _train_target_imitation_step(agent, state, kind: str,
                                 target_slot: int, target_mask) -> dict:
    target_mask = np.asarray(target_mask, dtype=np.float32)
    valid = np.where(target_mask > 0)[0]
    if (
        kind not in ("tv", "bc", "mover")
        or target_slot is None
        or int(target_slot) not in valid
        or len(valid) <= 1
    ):
        return {"trained": False, "correct": False, "loss": 0.0}
    try:
        _, _, logits = agent.net.forward_target_details(state, kind)
    except (AttributeError, ValueError):
        return {"trained": False, "correct": False, "loss": 0.0}
    masked = masked_probabilities(logits, target_mask)
    selected = int(target_slot)
    d_target = masked.astype(np.float32)
    d_target[selected] -= 1.0
    d_target *= target_mask
    agent.net.backward_target(kind, d_target)
    return {
        "trained": True,
        "correct": _argmax_masked_logits(logits, target_mask) == selected,
        "loss": float(-np.log(masked[selected] + 1e-9)),
    }
