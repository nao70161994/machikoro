# agent.py - GAE Actor-Critic エージェント

import numpy as np
from .network import PolicyValueNet
from .encode import encode_state, encode_state_v2, STATE_DIM, STATE_DIM_4P
from .game_env import NUM_ACTIONS, ACT_BC_BASE, ACT_BC_SIZE, ACT_PASS
from .action_selection import (
    business_distribution, business_gradients, gate_probabilities, select_training_action,
)
from .target_selection import masked_probabilities


class RLAgent:
    """
    GAE (Generalized Advantage Estimation) Actor-Critic エージェント。
    λ=0.95 で MC に近い形で全ステップにシグナルを伝播させる。
    TD(0) の「報酬が終端だけなので中間ステップの advantage ≈ 0」問題を解消。
    """

    def __init__(self, hidden: int = 256, lr: float = 3e-4,
                 entropy_coef: float = 0.05, gamma: float = 0.99,
                 lam: float = 0.95, state_dim: int = STATE_DIM,
                 target_slots: int = 0):
        self.state_dim = state_dim
        self.net = PolicyValueNet(state_dim, NUM_ACTIONS, hidden=hidden, lr=lr, target_slots=target_slots)
        self.gamma = gamma
        self.lam   = lam
        self.entropy_coef = entropy_coef
        self._reset_buf()

    def _reset_buf(self):
        self.states      = []
        self.actions     = []
        self.exchanges   = []
        self.masks       = []
        self.target_kinds = []
        self.target_slots = []
        self.target_masks = []
        self.log_probs   = []
        self.values      = []   # V(s_t)
        self.rewards     = []
        self.next_values = []   # V(s_{t+1})  ← TD 用
        self.dones       = []   # ゲーム終了フラグ
        self.target_loss_weight = 1.0
        self.rare_pending_loss_weight = 1.0

    def _encode_env(self, env) -> np.ndarray:
        player_count = len(getattr(env, "players", []))
        if self.state_dim == STATE_DIM_4P:
            return encode_state_v2(env)
        if self.state_dim == STATE_DIM:
            if player_count > 2:
                raise ValueError(
                    f"2-player RLAgent state_dim={STATE_DIM} cannot encode {player_count} players"
                )
            return encode_state(env)
        raise ValueError(f"unsupported RLAgent state_dim: {self.state_dim}")

    def select_action(self, env, epsilon: float = 0.0) -> int:
        state = self._encode_env(env)
        decision = select_training_action(env, self.net, state, epsilon)
        self.states.append(state)
        self.actions.append(decision.action)
        self.exchanges.append(decision.exchange)
        self.masks.append(decision.mask)
        self.target_kinds.append(decision.target_kind)
        self.target_slots.append(decision.target_slot)
        self.target_masks.append(decision.target_mask)
        self.log_probs.append(decision.log_prob)
        self.values.append(float(decision.value))
        return decision.action

    def store_transition(self, reward: float, next_env, done: bool):
        """
        select_action 後に呼ぶ。
        next_env: 行動後の環境（next_state の価値計算に使う）
        """
        self.rewards.append(reward)
        self.dones.append(done)

        if done:
            self.next_values.append(0.0)
        else:
            next_state = self._encode_env(next_env)
            _, v_next  = self.net.forward(next_state)
            self.next_values.append(float(v_next))

    def train(self) -> dict:
        T = len(self.rewards)
        if T == 0:
            self._reset_buf()
            return {}

        rewards = np.array(self.rewards,      dtype=np.float32)
        values  = np.array(self.values[:T],   dtype=np.float32)
        v_next  = np.array(self.next_values,  dtype=np.float32)
        dones   = np.array(self.dones,        dtype=np.float32)

        # TD 残差
        delta = rewards + self.gamma * v_next * (1 - dones) - values

        # GAE（後ろから累積）
        # λ=0.95 で MC に近い形で全ステップに信号を伝播させる
        advantages = np.zeros(T, dtype=np.float32)
        gae = 0.0
        for t in reversed(range(T)):
            gae = delta[t] + self.gamma * self.lam * (1 - dones[t]) * gae
            advantages[t] = gae

        # 価値ターゲット = 純 MC リターン（バイアスなし）
        # ブートストラップ依存の G = advantages + values はターゲットが動き続ける問題がある
        G_mc = np.zeros(T, dtype=np.float32)
        g = 0.0
        for t in reversed(range(T)):
            if dones[t]:
                g = rewards[t]
            else:
                g = rewards[t] + self.gamma * g
            G_mc[t] = g
        G = np.clip(G_mc, -1.0, 1.0)   # tanh 出力 [-1,1] に合わせてクリップ

        # advantage を正規化（分散低減）
        adv_mean = advantages.mean()
        adv_std  = advantages.std() + 1e-8
        adv_norm = (advantages - adv_mean) / adv_std

        total_pl = 0.0
        total_vl = 0.0
        target_pending_steps = 0
        target_update_steps = 0
        tv_target_updates = 0
        bc_target_updates = 0
        mover_target_updates = 0
        bc_action_updates = 0
        bc_skip_updates = 0
        target_loss_weight = max(1.0, float(getattr(self, "target_loss_weight", 1.0)))
        rare_pending_loss_weight = max(1.0, float(getattr(self, "rare_pending_loss_weight", 1.0)))

        def entropy_logit_grad(probs: np.ndarray, valid_mask: np.ndarray) -> np.ndarray:
            grad = np.zeros_like(probs)
            valid = valid_mask > 0
            if not np.any(valid):
                return grad
            p = probs[valid]
            log_p = np.log(p + 1e-9)
            mean_term = float(np.sum(p * (log_p + 1.0)))
            grad[valid] = p * ((log_p + 1.0) - mean_term)
            return grad

        for t in range(T):
            state  = self.states[t]
            action = self.actions[t]
            mask   = self.masks[t]
            target_kind = self.target_kinds[t] if t < len(self.target_kinds) else None
            target_slot = self.target_slots[t] if t < len(self.target_slots) else None
            target_mask = self.target_masks[t] if t < len(self.target_masks) else None
            if target_kind in ("tv", "bc", "mover"):
                target_pending_steps += 1
            adv    = float(adv_norm[t])
            g_t    = float(G[t])

            n_valid  = int(mask.sum())
            is_bc = (ACT_BC_BASE <= action < ACT_BC_BASE + ACT_BC_SIZE)
            bc_available = bool(mask[ACT_BC_BASE:ACT_BC_BASE + ACT_BC_SIZE].any())

            if bc_available and n_valid > 1:
                if is_bc:
                    bc_action_updates += 1
                elif action == ACT_PASS:
                    bc_skip_updates += 1
                # ── ビジネスセンター: factored head で学習 ──
                joint, value, policy_logits = business_distribution(self.net, state, mask)
                bc_gate_enabled = policy_logits is not None
                # PASS must train against the proposal actually sampled before the gate.
                proposal = self.exchanges[t] if t < len(self.exchanges) else None
                exchange_action = action if is_bc else proposal
                if exchange_action is None:  # Exploration or older episode data.
                    exchange_action = ACT_BC_BASE + int(joint.argmax())
                d_give, d_take = business_gradients(
                    joint, action, adv, self.entropy_coef * entropy_logit_grad(joint, joint),
                )
                d_give *= rare_pending_loss_weight
                d_take *= rare_pending_loss_weight

                d_policy = np.zeros(NUM_ACTIONS, dtype=np.float32)
                gate_probability = 1.0
                if bc_gate_enabled:
                    gate_pair = gate_probabilities(policy_logits, exchange_action)
                    gate_policy = np.zeros(NUM_ACTIONS, dtype=np.float32)
                    gate_policy[ACT_PASS] = gate_pair[0]
                    gate_policy[exchange_action] = gate_pair[1]
                    gate_mask = np.zeros(NUM_ACTIONS, dtype=np.float32)
                    gate_mask[ACT_PASS] = 1.0
                    gate_mask[exchange_action] = 1.0
                    d_policy = gate_policy.copy()
                    d_policy[action] -= 1.0
                    d_policy *= adv * rare_pending_loss_weight
                    d_policy *= gate_mask
                    d_policy += self.entropy_coef * entropy_logit_grad(gate_policy, gate_mask) * rare_pending_loss_weight
                    gate_probability = float(gate_policy[action])

                d_value = (value - g_t) * (1.0 - value ** 2)
                has_target = (
                    is_bc
                    and target_kind == "bc"
                    and target_slot is not None
                    and target_mask is not None
                    and len(target_mask) > 0
                    and getattr(self.net, "bc_target_head", None) is not None
                    and int(np.sum(target_mask)) > 0
                )
                if has_target:
                    target_update_steps += 1
                    bc_target_updates += 1
                    _, _, target_logits = self.net.forward_target_details(state, "bc")
                    masked_target = masked_probabilities(target_logits, target_mask).astype(np.float32)
                    d_target = masked_target.copy()
                    d_target[int(target_slot)] -= 1.0
                    d_target *= adv
                    d_target *= target_mask
                    d_target += self.entropy_coef * entropy_logit_grad(masked_target, target_mask)
                    d_target *= target_loss_weight
                    if bc_gate_enabled:
                        self.net.backward_bc_target_gate("bc", d_policy, d_target, d_give, d_take, d_value)
                    else:
                        self.net.backward_bc_target("bc", d_target, d_give, d_take, d_value)
                    total_pl += float(-np.log(masked_target[int(target_slot)] + 1e-9) * adv * target_loss_weight)
                else:
                    if bc_gate_enabled:
                        self.net.backward_bc_gate(d_policy, d_give, d_take, d_value)
                    else:
                        self.net.backward_bc(d_give, d_take, d_value)

                if is_bc:
                    probability = joint.flat[action - ACT_BC_BASE]
                    total_pl += float(-np.log(probability + 1e-9) * adv * rare_pending_loss_weight)
                if bc_gate_enabled:
                    total_pl += float(-np.log(gate_probability + 1e-9) * adv * rare_pending_loss_weight)
                total_vl += float((value - g_t) ** 2)

            else:
                # ── 通常行動 ──
                _, value, logits = self.net.forward_details(state)
                masked = masked_probabilities(logits, mask).astype(np.float32)

                # 強制行動（有効手が1つだけ）は方策勾配から除外
                if n_valid > 1:
                    # 方策勾配: (masked_policy - one_hot) * advantage
                    d_logit = masked.copy()
                    d_logit[action] -= 1.0
                    d_logit *= adv
                    d_logit *= mask   # 無効行動には勾配を流さない
                    d_entropy = self.entropy_coef * entropy_logit_grad(masked, mask)
                    d_policy  = d_logit + d_entropy
                    total_pl += float(-np.log(masked[action] + 1e-9) * adv)
                else:
                    # 強制行動: 方策更新なし（価値関数の学習のみ）
                    d_policy = np.zeros_like(masked)

                # 価値損失 (MSE through tanh) は常に更新
                d_value = (value - g_t) * (1.0 - value ** 2)
                has_target = (
                    target_kind in ("tv", "mover")
                    and target_slot is not None
                    and target_mask is not None
                    and len(target_mask) > 0
                    and getattr(self.net, f"{target_kind}_target_head", None) is not None
                    and int(np.sum(target_mask)) > 0
                )
                if has_target:
                    target_update_steps += 1
                    if target_kind == "tv":
                        tv_target_updates += 1
                    elif target_kind == "mover":
                        mover_target_updates += 1
                    _, _, target_logits = self.net.forward_target_details(state, target_kind)
                    masked_target = masked_probabilities(target_logits, target_mask).astype(np.float32)
                    d_target = masked_target.copy()
                    d_target[int(target_slot)] -= 1.0
                    d_target *= adv
                    d_target *= target_mask
                    d_target += self.entropy_coef * entropy_logit_grad(masked_target, target_mask)
                    d_target *= target_loss_weight
                    self.net.backward_with_target(target_kind, d_policy, d_target, d_value)
                    total_pl += float(-np.log(masked_target[int(target_slot)] + 1e-9) * adv * target_loss_weight)
                else:
                    self.net.backward(d_policy, d_value)
                total_vl += float((value - g_t) ** 2)

        stats = {
            "policy_loss": total_pl / T,
            "value_loss":  total_vl / T,
            "mean_G":      float(G.mean()),
            "mean_adv":    float(adv_mean),   # 正規化前の平均優位性
            "target_pending_rate": float(target_pending_steps / T),
            "target_update_rate": float(target_update_steps / T),
            "tv_target_rate": float(tv_target_updates / T),
            "bc_target_rate": float(bc_target_updates / T),
            "mover_target_rate": float(mover_target_updates / T),
            "bc_action_rate": float(bc_action_updates / T),
            "bc_skip_rate": float(bc_skip_updates / T),
            "target_loss_weight": target_loss_weight,
            "rare_pending_loss_weight": rare_pending_loss_weight,
        }
        self._reset_buf()
        return stats

    def save(self, path: str):
        self.net.save(path)

    def load(self, path: str):
        requested_target_slots = int(getattr(self.net, "target_slots", 0) or 0)
        self.net.load(path)
        self.net.ensure_target_heads(requested_target_slots)
