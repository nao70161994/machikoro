"""Action selection shared by the training loops and the public RL agent."""

import random
from typing import NamedTuple, Optional

import numpy as np

from .cards import NUM_CARDS
from .encode import action_mask
from .game_env import ACT_BC_BASE, ACT_BC_SIZE, ACT_PASS
from .target_selection import (
    _apply_pending_target_choice, _capture_pending_target, masked_probabilities,
)


class TrainingDecision(NamedTuple):
    action: int
    value: float
    log_prob: float
    exchange: Optional[int]
    mask: np.ndarray
    target_kind: Optional[str]
    target_slot: Optional[int]
    target_mask: np.ndarray


def business_distribution(net, state, mask):
    """Normalize the sum of the two head logits over legal pairs only."""
    if getattr(net, "bc_skip_gate_version", 0) > 0:
        _, _, _, value, policy, give, take = net.forward_bc_gate_details(state)
    else:
        _, _, value, give, take = net.forward_bc_details(state)
        policy = None
    legal = mask[ACT_BC_BASE:ACT_BC_BASE + ACT_BC_SIZE].reshape(NUM_CARDS, NUM_CARDS)
    scores = np.add.outer(np.asarray(give, dtype=np.float64), np.asarray(take, dtype=np.float64))
    return masked_probabilities(scores, legal), value, policy if mask[ACT_PASS] else None


def business_gradients(probs, action, advantage=1.0, entropy_gradient=None):
    """Each head contributes once to each joint score in its row or column."""
    gradient = np.zeros_like(probs)
    if action != ACT_PASS:
        gradient[:] = probs
        gradient.flat[action - ACT_BC_BASE] -= 1.0
        gradient *= advantage
        if entropy_gradient is not None:
            gradient += entropy_gradient
    return gradient.sum(axis=1).astype(np.float32), gradient.sum(axis=0).astype(np.float32)


def gate_probabilities(policy_logits, exchange):
    return masked_probabilities([policy_logits[ACT_PASS], policy_logits[exchange]], [1, 1])


def _choose_action(net, state, mask, epsilon, greedy):
    business = bool(mask[ACT_BC_BASE:ACT_BC_BASE + ACT_BC_SIZE].any())
    if business:
        joint, value, policy_logits = business_distribution(net, state, mask)
        probs = joint.ravel()
    else:
        _, value, logits = net.forward_details(state)
        probs = masked_probabilities(logits, mask)
    if not probs.any():
        raise ValueError("cannot choose an action without legal candidates")
    if epsilon > 0 and random.random() < epsilon:
        valid = np.flatnonzero(mask)
        return int(random.choice(valid)), value, -float(np.log(len(valid))), None

    index = int(np.argmax(probs) if greedy else np.random.choice(len(probs), p=probs))
    log_prob = float(np.log(probs[index]))
    if not business:
        return index, value, log_prob, None

    exchange = ACT_BC_BASE + index
    action = exchange
    if policy_logits is not None:
        gate = gate_probabilities(policy_logits, exchange)
        choice = int(np.argmax(gate) if greedy else np.random.choice(2, p=gate))
        log_prob += float(np.log(gate[choice]))
        if choice == 0:
            action = ACT_PASS
    return action, value, log_prob, exchange


def _select_action(net, state, mask, epsilon):
    return _choose_action(net, state, mask, epsilon, greedy=False)[:2]


def _greedy_action(net, state, mask):
    return _choose_action(net, state, mask, 0.0, greedy=True)[0]


def select_training_action(env, net, state, epsilon):
    # The pending target determines which exchanges are legal.
    _apply_pending_target_choice(env, net, state, epsilon=epsilon, greedy=False)
    target = _capture_pending_target(env, net)
    mask = action_mask(env)
    return TrainingDecision(*_choose_action(net, state, mask, epsilon, greedy=False), mask, *target)
