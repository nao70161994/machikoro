"""Generate pending-action examples and train against legal teacher choices."""

import random

import numpy as np

from .action_selection import (
    _greedy_action, business_distribution, business_gradients, gate_probabilities,
)
from .agent import RLAgent
from .cards import CARD_INDEX, CARD_NAMES, NUM_CARDS
from .encode import action_mask
from .game_env import (
    ACT_BC_BASE, ACT_BC_SIZE, ACT_MOVER_BASE, ACT_PASS, ACT_TV_TARGET,
    MachikoroEnv, NUM_ACTIONS, PHASE_PENDING,
)
from .target_selection import (
    _apply_pending_target_choice, _pending_target_kind, _target_slot_mask,
    _train_target_imitation_step, masked_probabilities,
)
from .training import _encode_for_agent


def _safe_ratio(value, total):
    if total <= 0:
        return 0.0
    return value / total


def _train_imitation_step(agent: RLAgent, state, mask, action) -> dict:
    valid = np.where(mask > 0)[0]
    if len(valid) <= 1 or action not in valid:
        return {"trained": False, "loss": 0.0}

    is_bc = (ACT_BC_BASE <= action < ACT_BC_BASE + ACT_BC_SIZE)
    bc_available = bool(mask[ACT_BC_BASE:ACT_BC_BASE + ACT_BC_SIZE].any())
    gate_enabled = int(getattr(agent.net, "bc_skip_gate_version", 0)) > 0
    if bc_available and (is_bc or (gate_enabled and action == ACT_PASS)):
        joint, _, policy_logits = business_distribution(agent.net, state, mask)
        exchange_action = action if is_bc else ACT_BC_BASE + int(joint.argmax())
        d_give, d_take = business_gradients(joint, action)
        loss = -np.log(joint.flat[action - ACT_BC_BASE] + 1e-9) if is_bc else 0.0
        if policy_logits is not None:
            gate_p = gate_probabilities(policy_logits, exchange_action)
            d_policy = np.zeros(NUM_ACTIONS, dtype=np.float32)
            d_policy[ACT_PASS] = gate_p[0]
            d_policy[exchange_action] = gate_p[1]
            d_policy[action] -= 1.0
            agent.net.backward_bc_gate(d_policy, d_give, d_take, 0.0)
            chosen_gate_index = 0 if action == ACT_PASS else 1
            loss += -np.log(gate_p[chosen_gate_index] + 1e-9)
        else:
            agent.net.backward_bc(d_give, d_take, 0.0)
        return {"trained": True, "loss": float(loss)}

    _, _, logits = agent.net.forward_details(state)
    masked = masked_probabilities(logits, mask)
    d_policy = masked.astype(np.float32)
    d_policy[action] -= 1.0
    d_policy *= mask
    agent.net.backward(d_policy, 0.0)
    return {"trained": True, "loss": float(-np.log(masked[action] + 1e-9))}


def _replace_curriculum_cards(env: MachikoroEnv, player_index: int,
                              card_names) -> None:
    """Install a small synthetic inventory while keeping acquisition order valid."""
    player = env.players[player_index]
    player.cards = {name: 0 for name in CARD_NAMES}
    player.dormant = {name: 0 for name in CARD_NAMES}
    player.card_order = []
    player.card_order_dormant = []
    for name in card_names:
        env._add_one_card(player, name)


def _configure_pending_curriculum_env(sample_index: int, player_count: int, *, env_factory=MachikoroEnv):
    env = env_factory(player_count=player_count)
    kinds = (("businessExchange", "businessSkip") if player_count == 2
             else ("tv", "businessExchange", "businessSkip", "mover"))
    variant, kind_index = divmod(sample_index, len(kinds))
    kind = kinds[kind_index]
    # Rotate seats between cycles even when the number of kinds equals the player count.
    env.current = (variant + kind_index) % player_count
    opponents = [index for index in range(player_count) if index != env.current]
    random.shuffle(opponents)
    for rank, player_index in enumerate(opponents):
        env.players[player_index].coins = 3 + rank * 3 + random.randint(0, 1)

    env.phase = PHASE_PENDING
    if kind == "tv":
        env.pending_tv = 1
        env._append_pending("pendingTV")
    elif kind.startswith("business"):
        env.pending_biz = 1
        env._append_pending("pendingBusiness")
        if kind == "businessExchange":
            highest = env._target_opponent_slots()[0]
            premium_cards = ("鉱山", "サンマ漁船", "マグロ漁船")
            target_card = premium_cards[variant % len(premium_cards)]
            _replace_curriculum_cards(env, env.current, ("麦畑", "パン屋", "食品倉庫"))
            for player_index in opponents:
                _replace_curriculum_cards(env, player_index, ("麦畑", "パン屋", "改装屋"))
            env._add_one_card(env.players[highest], target_card)
        else:
            # Force the skip example to be genuinely harmful: the current player
            # can only give a valuable engine card for an opponent's cheap card.
            _replace_curriculum_cards(env, env.current, ("食品倉庫", "ピザ屋"))
            for player_index in opponents:
                _replace_curriculum_cards(env, player_index, ("麦畑",))
    else:
        env.pending_mover = 1
        env._append_pending("pendingMover")
        # Keep Mover curriculum actions grounded in a deterministic, legal
        # inventory instead of labeling random initial cards.  Include both
        # active and dormant low-value cards so the head learns the same
        # choices exercised by the special regression scenarios.
        _replace_curriculum_cards(env, env.current, ("食品倉庫", "麦畑", "パン屋", "貸金業"))
        for player_index in opponents:
            _replace_curriculum_cards(env, player_index, ("麦畑", "パン屋"))
        if variant % 3 == 2:
            # Keep the teacher action (麦畑 or パン屋) legal while still
            # exposing a dormant card in the state for the target head.
            env.players[env.current].dormant["食品倉庫"] = 1
            env._sync_card_order(env.players[env.current])

    slots = env._target_opponent_slots()
    visible_slots = slots[:min(3, len(slots))]
    if kind == "mover":
        # Mover should avoid helping the leader; keep the target label on the
        # safest visible recipient while varying the legal card inventory.
        target_index = visible_slots[-1]
    else:
        target_index = visible_slots[0]

    if kind == "tv":
        action = ACT_TV_TARGET
    elif kind == "businessExchange":
        give_name = "パン屋" if variant % 2 == 0 else "麦畑"
        give_index = CARD_INDEX[give_name]
        take_index = CARD_INDEX[target_card]
        action = ACT_BC_BASE + give_index * NUM_CARDS + take_index
    elif kind == "businessSkip":
        action = ACT_PASS
    else:
        give_name = "麦畑" if variant % 2 == 0 else "パン屋"
        action = ACT_MOVER_BASE + CARD_INDEX[give_name]
    return env, kind, target_index, action


def run_pending_curriculum(agent: RLAgent, samples: int,
                           player_count_range: tuple[int, int],
                           head_learning_rate: float = 0.0,
                           player_counts=None, *,
                           configure_env=_configure_pending_curriculum_env,
                           train_step=_train_imitation_step) -> dict:
    if samples <= 0:
        return {
            "samples": 0, "targetExamples": 0, "targetTrained": 0,
            "targetAccuracy": float("nan"), "targetLoss": float("nan"),
            "actionExamples": 0, "actionTrained": 0, "actionLoss": float("nan"),
            "kinds": {},
        }
    # Legacy checkpoints predate the explicit exchange/skip gate.  A
    # curriculum that contains skip examples must opt into the gate before
    # training, otherwise those examples only touch zero give/take gradients.
    if int(getattr(agent.net, "bc_skip_gate_version", 0)) == 0:
        agent.net.bc_skip_gate_version = 1
    min_count, max_count = player_count_range
    curriculum_counts = tuple(sorted(set(
        int(count) for count in (player_counts or range(min_count, max_count + 1))
        if min_count <= int(count) <= max_count
    )))
    curriculum_heads = (
        agent.net.policy_head,
        agent.net.bc_give_head,
        agent.net.bc_take_head,
    )
    original_head_rates = [head.lr for head in curriculum_heads]
    curriculum_rate = float(head_learning_rate or 0.0)
    if curriculum_rate > 0:
        for head in curriculum_heads:
            head.lr = curriculum_rate
    target_examples = target_trained = target_correct = 0
    action_examples = action_trained = 0
    target_loss = action_loss = 0.0
    kind_counts = {}
    try:
        for sample_index in range(samples):
            if max_count <= 2:
                player_count = 2
            else:
                multiplayer_counts = [count for count in curriculum_counts if count >= 3]
                player_count = random.choice(multiplayer_counts)
            env, curriculum_kind, target_index, action = configure_env(sample_index, player_count)
            kind_counts[curriculum_kind] = kind_counts.get(curriculum_kind, 0) + 1
            state = _encode_for_agent(env, agent)
            target_kind = _pending_target_kind(env)
            target_slots = int(getattr(agent.net, "target_slots", 0) or 0)
            target_mask = _target_slot_mask(env, target_slots, target_kind)
            slots = env._target_opponent_slots()
            target_slot = slots.index(target_index) if target_index in slots else None
            target_result = _train_target_imitation_step(
                agent, state, target_kind, target_slot, target_mask
            )
            target_examples += 1
            if target_result["trained"]:
                target_trained += 1
                target_correct += int(target_result["correct"])
                target_loss += target_result["loss"]

            env.set_pending_target_index(target_index)
            mask = action_mask(env)
            action_result = train_step(agent, state, mask, action)
            action_examples += 1
            if action_result["trained"]:
                action_trained += 1
                action_loss += action_result["loss"]
    finally:
        for head, original_rate in zip(curriculum_heads, original_head_rates):
            head.lr = original_rate

    return {
        "samples": samples,
        "targetExamples": target_examples,
        "targetTrained": target_trained,
        "targetAccuracy": _safe_ratio(target_correct, target_trained),
        "targetLoss": _safe_ratio(target_loss, target_trained),
        "actionExamples": action_examples,
        "actionTrained": action_trained,
        "actionLoss": _safe_ratio(action_loss, action_trained),
        "kinds": kind_counts,
    }


def _format_pending_curriculum_stats(prefix: str, stats: dict) -> str:
    return (
        f"{prefix}: samples={stats.get('samples', 0)} "
        f"target={stats.get('targetTrained', 0)}/{stats.get('targetExamples', 0)} "
        f"accuracy={stats.get('targetAccuracy', float('nan')):.1%} "
        f"targetLoss={stats.get('targetLoss', float('nan')):.4f} "
        f"action={stats.get('actionTrained', 0)}/{stats.get('actionExamples', 0)} "
        f"actionLoss={stats.get('actionLoss', float('nan')):.4f}"
    )


def run_imitation_pretraining(
    agent: RLAgent,
    games: int,
    opponents,
    max_steps: int = 1200,
    progress_every: int = 0,
    progress_callback=None,
    *,
    env_factory=MachikoroEnv,
    train_step=_train_imitation_step,
) -> dict:
    if games <= 0:
        return {"examples": 0, "trained": 0, "accuracy": float("nan"), "loss": float("nan")}

    from .heuristic import heuristic_action

    levels = [level for level in (opponents or []) if level in ("weak", "normal", "strong", "expert")]
    if not levels:
        levels = ["normal", "strong"]

    examples = 0
    trained = 0
    correct_before = 0
    total_loss = 0.0

    for game_index in range(games):
        env = env_factory()
        player_levels = [random.choice(levels), random.choice(levels)]
        for _ in range(max_steps):
            if env.done:
                break
            state = _encode_for_agent(env, agent)
            _apply_pending_target_choice(env, agent.net, state, epsilon=0.0, greedy=True)
            teacher = int(heuristic_action(env, player_levels[env.current]))
            mask = action_mask(env)
            if teacher not in np.where(mask > 0)[0]:
                valid = env.valid_actions()
                teacher = int(random.choice(valid))

            if _greedy_action(agent.net, state, mask) == teacher:
                correct_before += 1
            result = train_step(agent, state, mask, teacher)
            examples += 1
            if result["trained"]:
                trained += 1
                total_loss += result["loss"]
            env.step(teacher)

        completed_games = game_index + 1
        if (
            progress_callback is not None
            and progress_every > 0
            and (completed_games % progress_every == 0 or completed_games == games)
        ):
            progress_callback(completed_games, games)

    return {
        "examples": examples,
        "trained": trained,
        "accuracy": _safe_ratio(correct_before, examples),
        "loss": _safe_ratio(total_loss, trained),
        "opponents": ",".join(levels),
    }


def _format_imitation_stats(prefix: str, games: int, stats: dict) -> str:
    return (
        f"{prefix}: "
        f"games={games} "
        f"teacher={stats.get('opponents', '')} "
        f"examples={stats['examples']} "
        f"trained={stats['trained']} "
        f"acc_before={stats['accuracy']:.1%} "
        f"loss={stats['loss']:.3f}"
    )
