/**
 * Parâmetros, limiares e curvas de balanceamento de pressão da corrida,
 * polícia, helicóptero/sinalizadores e oponentes AI.
 *
 * Módulo 100% puro, imutável e sem alocações em runtime.
 */

export type PoliceBand = 1 | 2 | 3;

// ============================================================================
// 1. PRESSÃO DE CORRIDA E NÍVEL DE PROCURADO (1★–5★)
// ============================================================================

export const RACE_PRESSURE_BALANCE = {
  /** Valor máximo da barra de procurado (0..100). Aumentar exige mais infrações para 5★. */
  maxWanted: 100,
  /** Limiar mínimo de `pWanted` para ativar 1★ e liberar perseguição policial. Aumentar atrasa o início da perseguição. */
  wantedMinChase: 0.5,
  /** Número máximo de estrelas de procurado. */
  maxStars: 5,
  /** Pontos de `pWanted` por estrela (ceil(pWanted / 20)). Diminuir acelera a subida de estrelas. */
  pointsPerStar: 20,
  /** Estrela mínima para disparar callout de aumento de procurado na tela. */
  calloutMinStars: 2,
  /** Cooldown (s) entre callouts de procurado/polícia. Aumentar reduz frequência de avisos. */
  calloutCooldownSec: 2.0,
  /** Duração de referência (s) usada como fallback de progresso caso a pista não tenha comprimento válido. */
  fallbackRaceDurationSec: 150,
  /** Bônus multiplicador de ganho de `pWanted` ao longo da corrida (1.0 -> 1.35). Aumentar intensifica o fim da corrida. */
  wantedGainProgressBonus: 0.35,
  /** Tempo (s) sem infrações antes de `pWanted` começar a cair naturalmente. Aumentar mantém a pressão por mais tempo. */
  wantedDecayDelaySec: 8.0,
  /** Taxa base de decaimento natural de `pWanted` por segundo. Aumentar faz o procurado esfriar mais rápido. */
  decayRatePerSec: 0.85,
  /** Redução percentual da taxa de decaimento no fim da corrida (até -30%). Aumentar dificulta esfriar na volta final. */
  decayProgressReduction: 0.3,
  /** Ganhos base de `pWanted` por tipo de infração (antes do multiplicador da pista e do progresso). */
  wantedGains: {
    /** Colisão direta com trânsito civil. Aumentar sobe estrelas mais rápido em batidas. */
    trafficDirectCrash: 22,
    /** Raspão no trânsito civil. Aumentar pune mais finos muito próximos. */
    trafficGraze: 14,
    /** Destruir barraca de praia na calçada. */
    propBarraca: 12,
    /** Destruir guarda-sol na calçada. */
    propGuardasol: 10,
    /** Destruir cadeira ou cone na calçada. */
    propOther: 8,
  },
} as const;

/**
 * Converte `pWanted` (0..100) em estrelas (0..5) com a mesma regra para HUD e polícia.
 */
export function getWantedStars(pWanted: number): number {
  if (pWanted < RACE_PRESSURE_BALANCE.wantedMinChase) return 0;
  return Math.min(
    RACE_PRESSURE_BALANCE.maxStars,
    Math.ceil(pWanted / RACE_PRESSURE_BALANCE.pointsPerStar)
  );
}

/**
 * Normaliza `pWanted` para [0, 1].
 */
export function getWantedNorm(pWanted: number): number {
  return Math.max(0, Math.min(1, pWanted / RACE_PRESSURE_BALANCE.maxWanted));
}

// ============================================================================
// 2. POLÍCIA (PoliceAgent)
// ============================================================================

export const POLICE_BALANCE = {
  /** Quantidade máxima de viaturas ativas simultaneamente. Aumentar libera mais perseguidores juntos. */
  maxActive: 1,
  /** Tamanho fixo do pool de viaturas pré-alocadas na cena. */
  poolSize: 3,
  /** Número de contatos/investidas sólidas para derrubar o jogador (takedown). Aumentar dá mais tolerância. */
  hitsToTakedown: 3,
  /** Dimensões da caixa física da viatura (metros). */
  collider: {
    /** Meia-extensão longitudinal da viatura (m). */
    halfLength: 2.35,
    /** Meia-largura da viatura (m). */
    halfWidth: 1.08,
    /** Meia-extensão combinada viatura + moto (m) para colisão sólida com o jogador. */
    solidHalfLength: 3.35,
    /** Meia-largura combinada viatura + moto (m) para colisão sólida com o jogador. */
    solidHalfWidth: 1.55,
    /** Diferença máxima de altura (m) para ocorrer colisão jogador <-> viatura. */
    maxHeightDiff: 1.65,
  },
  /** Estado inicial/reset das viaturas no pool. */
  poolInit: {
    /** Posição inicial fora de vista no setup (m). */
    setupOffsetS: -200,
    /** Posição atrás do jogador no reset (m). */
    resetOffsetS: -120,
    /** Velocidade inicial no setup (m/s). */
    setupSpeed: 60,
    /** Velocidade inicial no reset (m/s). */
    resetSpeed: 54,
    /** Faixa normalizada inicial para índices pares. */
    laneNormEven: 5.4 / 17.2,
    /** Faixa normalizada inicial para índices ímpares. */
    laneNormOdd: 13.0 / 17.2,
  },
  /** Composição da curva de agressividade policial (0..1) e faixas 1/2/3. */
  aggression: {
    /** Peso de `wantedNorm` na agressividade total. Aumentar faz as estrelas pesarem mais que o avanço da corrida. */
    wantedWeight: 0.78,
    /** Peso de `raceProgressNorm` na agressividade total. Aumentar deixa o fim da corrida mais agressivo. */
    progressWeight: 0.22,
    /** Limiar de agressividade para entrar na faixa 2 (média, 2★–3★). */
    band2Threshold: 0.3,
    /** Limiar de agressividade para entrar na faixa 3 (alta, 4★–5★). */
    band3Threshold: 0.65,
    /** Base da escala derivada `aggressiveness` (0.22..1.0). Aumentar eleva a resposta mínima da viatura. */
    derivedBase: 0.22,
    /** Amplitude da escala derivada `aggressiveness`. */
    derivedSpan: 0.78,
  },
  /** Parâmetros específicos de cada faixa de agressividade (1 = baixa, 2 = média, 3 = alta). */
  bands: {
    low: {
      /** Duração base do aviso (telegraph) antes da investida (s). Aumentar facilita esquiva. */
      telegraphBaseSec: 0.68,
      /** Redução do aviso conforme avança dentro da faixa (s). */
      telegraphFracReductionSec: 0.06,
      /** Intervalo mínimo entre investidas (s). Aumentar dá mais respiro ao jogador. */
      attackIntervalMinSec: 2.8,
      /** Variação aleatória somada ao intervalo mínimo (s). */
      attackIntervalSpanSec: 0.6,
      /** Bônus base de velocidade de alcance sobre o jogador (m/s). Aumentar fecha distância mais rápido. */
      catchupBonusBase: 8.0,
      /** Bônus extra de alcance dentro da faixa (m/s). */
      catchupBonusSpan: 2.5,
      /** Teto base de velocidade de perseguição (m/s). Aumentar dificulta fuga sem nitro. */
      catchupCapBase: 70.0,
      /** Acréscimo de teto dentro da faixa (m/s). */
      catchupCapSpan: 2.5,
      /** Afastamento lateral de flanqueio ao lado do jogador (m). Diminuir cola mais a viatura. */
      flankGap: 3.25,
      /** Distância à frente (m) exigida para acumular fuga nesta faixa. Aumentar dificulta despistar. */
      evadeDistance: 58,
      /** Tempo sustentado (s) necessário para concluir o despiste. Aumentar exige fuga mais longa. */
      evadeHoldTimeSec: 2.3,
      /** Fração mínima da velocidade base do jogador para contar fuga em alta velocidade. */
      escapeSpeedMult: 0.94,
      /** Distância extra para fuga se o procurado já zerou abaixo do mínimo. */
      escapeUnwantedDeltaS: 58,
      /** Distância extra com nitro recente (não usado nesta faixa). */
      escapeRecentNitroDeltaS: 0,
    },
    medium: {
      telegraphBaseSec: 0.55,
      telegraphFracReductionSec: 0.07,
      attackIntervalMinSec: 1.8,
      attackIntervalSpanSec: 0.5,
      catchupBonusBase: 11.5,
      catchupBonusSpan: 3.5,
      catchupCapBase: 75.5,
      catchupCapSpan: 3.5,
      flankGap: 2.85,
      evadeDistance: 74,
      evadeHoldTimeSec: 3.4,
      escapeSpeedMult: 0.99,
      escapeUnwantedDeltaS: 0,
      escapeRecentNitroDeltaS: 0,
    },
    high: {
      telegraphBaseSec: 0.44,
      telegraphFracReductionSec: 0.09,
      attackIntervalMinSec: 1.1,
      attackIntervalSpanSec: 0.4,
      catchupBonusBase: 16.5,
      catchupBonusSpan: 4.5,
      catchupCapBase: 83.0,
      catchupCapSpan: 3.5,
      flankGap: 2.5,
      evadeDistance: 86,
      evadeHoldTimeSec: 4.2,
      escapeSpeedMult: 1.03,
      escapeUnwantedDeltaS: 0,
      /** Distância extra para escapar na faixa alta usando apenas nitro comum recente (m). */
      escapeRecentNitroDeltaS: 94,
    },
  },
  /** Spawn e entrada da viatura na perseguição. */
  spawn: {
    /** Timer inicial antes da primeira checagem de spawn na instância (s). */
    initialFieldTimerSec: 12,
    /** Atraso mínimo para spawnar viatura ao atingir 1★ sem cooldown (s). Aumentar atrasa aparição. */
    delayMinSec: 1.0,
    /** Variação aleatória do atraso de spawn (s) -> 1.0s..1.8s. */
    delaySpanSec: 0.8,
    /** Teto de espera permitido ao atingir 1★ sem cooldown ativo (s). */
    delayMaxSec: 1.8,
    /** Velocidade mínima do jogador (m/s) para a viatura entrar em cena. */
    minPlayerSpeed: 20,
    /** Distância mínima atrás do jogador no spawn (m). Aumentar faz a viatura surgir mais longe. */
    behindMinDist: 42,
    /** Variação aleatória da distância atrás no spawn (m). */
    behindSpanDist: 14,
    /** Margem lateral em relação ao canteiro central no spawn (m). */
    medianMarginOffset: 2.2,
    /** Diferença mínima de espaço entre lados para escolher `attackSide` determinístico no spawn (m). */
    attackSideRoomDiff: 1.5,
    /** Deslocamento lateral inicial relativo ao jogador no spawn (m). */
    lateralOffset: 3.6,
    /** Tempo mínimo inicial de trava de lado (`sideLockTimer`) no spawn (s). */
    sideLockMinSec: 1.6,
    /** Variação aleatória do `sideLockTimer` no spawn (s). */
    sideLockSpanSec: 0.6,
    /** Cooldown inicial antes de poder cruzar canteiro após spawn (s). */
    laneCrossCooldownSec: 1.0,
    /** Cooldown inicial de ajuste de faixa em 1★–2★ (s). */
    laneAdjustLowStarsSec: 1.4,
    /** Cooldown inicial de ajuste de faixa em 3★–5★ (s). */
    laneAdjustHighStarsSec: 0.45,
    /** Cooldown de callout ao spawnar viatura (s). */
    calloutCooldownSec: 3.5,
  },
  /** Limites de pista, canteiro central, contramão e tempos de reação/trava lateral. */
  laneAndMedian: {
    /** Estrela mínima em que a viatura pode cruzar o canteiro para perseguir na contramão. */
    crossMedianMinStars: 3,
    /** Margem mínima da borda externa da pista para viaturas (m). */
    roadOuterMargin: 2.1,
    /** Limite externo mínimo de segurança (m). */
    roadOuterMin: 2.5,
    /** Margem segura somada à meia-largura do canteiro central em movimento (m). */
    medianSafeMarginOffset: 2.1,
    /** Folga mínima entre margem do canteiro e borda externa (m). */
    medianOuterGap: 0.6,
    /** Zona morta mínima no centro da pista para considerar lado indefinido (m). */
    centerDeadZoneMin: 0.6,
    /** Margem mínima para confirmar que a viatura assentou no lado alvo (m). */
    firmSideMarginMin: 1.0,
    /** Acréscimo à meia-largura do canteiro para confirmar lado assentado (m). */
    firmSideMarginMedianOffset: 0.8,
    /** Tolerância de borda no clamp físico contínuo para evitar inversão instantânea (m). */
    physClampEdgeTolerance: 0.05,
    /** Tempo de reação (s) antes de cruzar canteiro ou reajustar faixa em 3★, 4★ e 5★. Diminuir torna reação mais imediata. */
    starReactionSec: {
      stars3: 0.55,
      stars4: 0.45,
      stars5: 0.35,
    },
    /** Fator de decaimento do `laneReactionTimer` quando o jogador está sobre o eixo central. */
    centerDeadZoneReactionDecayMult: 0.5,
    /** Cooldown mínimo entre cruzamentos de canteiro (s). Aumentar impede zigue-zague entre pistas. */
    laneCrossCooldownMinSec: 1.0,
    /** Variação aleatória do cooldown de cruzamento de canteiro (s). */
    laneCrossCooldownSpanSec: 0.4,
    /** Tempo mínimo de trava de lado (`sideLockTimer`) durante perseguição/ataque (s). */
    sideLockMinSec: 1.5,
    /** Variação aleatória de `sideLockTimer` (s). */
    sideLockSpanSec: 0.7,
    /** Diferença lateral mínima para manter o lado atual em `pickLockedAttackSide` (m). */
    keepSideRelLatThreshold: 0.65,
    /** Espaço lateral mínimo necessário para manter o lado atual (m). */
    keepSideMinRoom: 2.2,
    /** Cooldown mínimo de ajuste de faixa em 1★–2★ (s). Aumentar facilita esquiva lateral. */
    lowStarsLaneAdjustMinSec: 1.35,
    /** Variação aleatória do ajuste de faixa em 1★–2★ (s). */
    lowStarsLaneAdjustSpanSec: 0.55,
    /** Limiar de `ramCooldown` abaixo do qual 1★–2★ volta a ajustar faixa antes da investida (s). */
    lowStarsRamAdjustThresholdSec: 0.45,
  },
  /** Limites de velocidade/aceleração lateral e cinemática por estado. */
  lateralKinematics: {
    defaultResp: 2.0,
    defaultMaxSpeedBase: 2.6,
    defaultMaxSpeedAggr: 1.6,
    defaultMaxAccelBase: 7.5,
    defaultMaxAccelAggr: 3.5,
    stunResp: 1.2,
    stunMaxSpeed: 1.8,
    stunMaxAccel: 5.5,
    calmResp: 1.4,
    calmMaxSpeed: 1.5,
    calmMaxAccel: 5.0,
    oppositeSideCruiseResp: 1.4,
    oppositeSideCruiseMaxSpeed: 2.0,
    oppositeSideCruiseMaxAccel: 5.5,
    oppositeSideInnerOffset: 0.8,
    oppositeSideOuterInset: 0.5,
    crossingMedianRespBase: 2.0,
    crossingMedianRespAggr: 0.8,
    crossingMedianMaxSpeedBase: 4.2,
    crossingMedianMaxSpeedAggr: 1.2,
    crossingMedianMaxAccelBase: 8.5,
    crossingMedianMaxAccelAggr: 2.5,
    sameSideLowStarsResp: 1.65,
    sameSideLowStarsMaxSpeedBase: 2.4,
    sameSideLowStarsMaxSpeedAggr: 0.7,
    sameSideLowStarsMaxAccel: 6.5,
    sameSideHighStarsRespBase: 2.1,
    sameSideHighStarsRespAggr: 0.9,
    sameSideHighStarsMaxSpeedBase: 3.2,
    sameSideHighStarsMaxSpeedAggr: 1.5,
    sameSideHighStarsMaxAccelBase: 8.0,
    sameSideHighStarsMaxAccelAggr: 2.8,
    telegraphResp: 2.2,
    telegraphMaxSpeed: 3.0,
    telegraphMaxAccel: 7.5,
    lungeBehindRespBase: 2.5,
    lungeBehindRespAggr: 1.2,
    lungeBehindMaxSpeedBase: 3.8,
    lungeBehindMaxSpeedAggr: 1.4,
    lungeBehindMaxAccelBase: 9.0,
    lungeBehindMaxAccelAggr: 2.5,
    lungeAheadRespBase: 2.1,
    lungeAheadRespAggr: 1.0,
    lungeAheadMaxSpeedBase: 3.4,
    lungeAheadMaxSpeedAggr: 1.1,
    lungeAheadMaxAccelBase: 8.0,
    lungeAheadMaxAccelAggr: 2.0,
    recoverResp: 1.8,
    recoverMaxSpeed: 2.5,
    recoverMaxAccel: 6.5,
    evadedResp: 1.5,
    evadedMaxSpeed: 2.1,
    evadedMaxAccel: 5.5,
    /** Multiplicador de velocidade lateral enquanto a viatura está no ar. */
    airLatSpeedMult: 0.28,
    /** Multiplicador de aceleração lateral enquanto a viatura está no ar. */
    airLatAccelMult: 0.35,
    /** Amortecimento de `latVel` ao encostar no limite físico da pista. */
    edgeLatVelDamp: 0.2,
    /** Velocidade mínima usada no cálculo do ângulo visual (`visualYaw`). */
    yawMinSpeed: 18,
    /** Fator de amplificação do `visualYaw` proporcional a `latVel / speed`. */
    yawScale: 1.45,
    /** Limite absoluto do `visualYaw` (rad). */
    yawMax: 0.2,
    /** Taxa de interpolação do `visualYaw`. */
    yawLerpRate: 8.5,
  },
  /** Comportamento longitudinal de perseguição, ataque, calma e fuga. */
  pursuitAndAttack: {
    /** Taxa de aceleração longitudinal em perseguição (base + agressividade). */
    accelLerpChasingBase: 3.2,
    accelLerpChasingAggr: 1.4,
    /** Taxa de aceleração longitudinal nos demais estados. */
    accelLerpOther: 2.9,
    /** Distância à frente do jogador (`relS`) acima da qual a viatura reduz para retornar ao flanco (m). */
    overshootRelS: 6.5,
    overshootBrakeBase: 5.5,
    overshootBrakeSlope: 0.7,
    overshootBrakeMax: 20,
    overshootMinSpeed: 20,
    /** Distância atrás a partir da qual aplica bônus progressivo de rubber-band (m). */
    distBoostStartGap: 8,
    distBoostBaseSlope: 0.2,
    distBoostAggrSlope: 0.2,
    distBoostMax: 13.0,
    /** Bônus extra de alcance se a viatura ficou muito para trás sem o jogador estar fugindo. */
    strandedGap: 95,
    strandedEvadeTimerMax: 0.1,
    strandedBoost: 5.5,
    /** Janela longitudinal (`relS`) para iniciar fase de `telegraph` (m). */
    attackTriggerRelSMin: -6.5,
    attackTriggerRelSMax: 6.5,
    /** Duração total da investida (`attackTimer` base + agressividade, s). */
    attackTimerBaseSec: 1.25,
    attackTimerAggrSec: 0.65,
    /** Aproximação lateral extra durante o `telegraph` em relação ao `flankGap` (m). */
    telegraphFlankInset: 0.35,
    telegraphCatchAdjSlope: 1.45,
    telegraphCatchAdjMin: -3.5,
    telegraphCatchAdjMax: 6.0,
    telegraphMinSpeed: 24,
    /** Limite longitudinal (`relS`) que distingue investida lateral de pressão à frente (m). */
    lungeBehindRelSMax: 4.5,
    lungeSpeedBonusBase: 2.2,
    lungeSpeedBonusAggr: 3.8,
    lungeTargetSideTolerance: -0.6,
    lungeTargetGap: 0.48,
    lungeAheadMinSpeed: 30,
    lungeAheadBrakeBase: 1.4,
    lungeAheadBrakeAggr: 0.6,
    lungeAheadTargetGap: 0.85,
    lungeAheadLaneAdjustSec: 0.4,
    /** Duração do recuo (`recover`) após acertar uma investida (s). */
    recoverDurationSec: 0.72,
    recoverMinSpeed: 20,
    recoverSpeedOffset: 5.5,
    recoverLateralOffset: 1.4,
    /** Limites longitudinais (`relS`) para encerrar ataque perdido e voltar a perseguir (m). */
    attackMissRelSMin: -14,
    attackMissRelSMax: 16,
    /** Velocidade-alvo enquanto atordoada por colisão no trânsito/rival. */
    stunMinSpeed: 16,
    stunSpeedOffset: 24,
    /** Modo calmo durante crash/respawn do jogador. */
    calmEvadedMinSpeed: 4,
    calmEvadedMaxSpeed: 12,
    calmEvadedSpeedOffset: 10,
    calmNearRelS: -24,
    calmNearMinSpeed: 12,
    calmNearSpeedOffset: 9,
    calmFarMinSpeed: 16,
    calmFarMaxSpeed: 44,
    calmFarSpeedOffset: 4,
    /** Retirada da viatura após despiste. */
    evadedMinSpeed: 12,
    evadedSpeedOffset: 24,
    /** Distância (m) para desativar viatura já em estado `evaded`. */
    evadedDespawnDist: 95,
  },
  /** Regras de despiste (fuga) e cooldown pós-fuga. */
  evasion: {
    /** Velocidade mínima relativa do jogador para contar fuga pela contramão em 1★–2★. */
    contramaoMinSpeedMult: 0.55,
    /** Limite longitudinal mínimo (`deltaS`) para fuga na contramão em 1★–2★ (m). */
    contramaoMinDeltaS: -35,
    /** Velocidade de preenchimento do timer de fuga na contramão vs fuga por distância. */
    contramaoProgressRateMult: 0.9,
    /** Pontuação bônus ao despistar a polícia. */
    scoreBonus: 300,
    /** Queda em `pWanted` ao concluir despiste. Aumentar facilita zerar o procurado. */
    evadeWantedDrop: 45,
    /** Cooldown mínimo (s) antes de nova viatura poder spawnar após despiste. Aumentar dá mais respiro. */
    respawnCooldownMinSec: 5.5,
    /** Variação aleatória somada ao cooldown pós-fuga (s) -> 5.5s..6.5s. */
    respawnCooldownSpanSec: 1.0,
    /** Cooldown de callout após despistar (s). */
    calloutCooldownSec: 2.4,
    /** Limiar de velocidade relativa abaixo do qual o progresso de fuga decai mais rápido. */
    decayFastSpeedMult: 0.92,
    /** Limiar de fração da distância de fuga abaixo do qual o progresso decai mais rápido. */
    decayFastDistMult: 0.75,
    /** Multiplicador de decaimento rápido do progresso de fuga. */
    decayFastRate: 2.5,
    /** Multiplicador de decaimento normal do progresso de fuga. */
    decayNormalRate: 1.4,
  },
  /** Colisões jogador <-> viatura, desequilíbrio (wobble) e derrubada (takedown). */
  combatAndTakedown: {
    /** Tempo (s) sem receber investida para zerar contador `policeHits`. Aumentar mantém risco por mais tempo. */
    hitResetTimeSec: 16.0,
    /** Multiplicador de decaimento do `policeHitResetTimer` quando não há viatura perseguindo. */
    hitResetNoPursuitDecayMult: 1.25,
    /** Cooldown mínimo (s) entre dois contatos contabilizados da mesma viatura. */
    contactHitCooldownSec: 1.1,
    /** Altura máxima da viatura (m) para contabilizar investida sólida. */
    ramMaxPoliceHeight: 1.35,
    /** Separação extra durante invulnerabilidade do jogador (m). */
    invulnSepPad: 0.35,
    /** Razão de penetração para classificar impacto como lateral vs longitudinal. */
    lateralImpactPenRatio: 0.85,
    /** Deslocamento lateral mínimo que também força classificação lateral (m). */
    lateralImpactAbsDl: 0.65,
    /** Folga extra na separação sólida (m). */
    solidSepPad: 0.08,
    /** Margem da borda da pista ao empurrar jogador lateralmente (m). */
    playerRoadMargin: 1.2,
    /** Velocidade lateral de recuo da viatura no impacto lateral (m/s). */
    lateralPoliceLatVel: 2.2,
    /** Fração mantida da velocidade lateral do jogador no impacto lateral. */
    lateralPlayerLatVelKeep: 0.55,
    /** Velocidade lateral mínima aplicada ao jogador no impacto lateral (m/s). */
    lateralPlayerLatVelMin: 6.4,
    /** Troca de momento quando o jogador bate na traseira da viatura. */
    rearHitPlayerSpeedMult: 0.86,
    rearHitPlayerMinSpeed: 12,
    rearHitPoliceBonus: 2.5,
    /** Troca de momento quando a viatura bate na traseira do jogador. */
    bumpedPlayerSpeedMult: 0.92,
    bumpedPoliceSpeedMult: 0.82,
    bumpedPoliceMinSpeed: 14,
    /** Efeitos das investidas não-fatais (1ª e 2ª batida). */
    ramHit: {
      /** Empurrão lateral base aplicado ao jogador (m/s). */
      pushLatVelBase: 9.5,
      /** Empurrão lateral extra proporcional à agressividade (m/s). */
      pushLatVelAggr: 2.5,
      /** Multiplicador de velocidade do jogador após investida (0.84 = -16%). */
      playerSpeedMult: 0.84,
      /** Duração do desequilíbrio (wobble) na moto após investida (s). Aumentar prolonga instabilidade. */
      wobbleDurationSec: 1.25,
      /** Redução máxima de velocidade máxima durante o wobble (14%). */
      wobbleSpeedPenalty: 0.14,
      /** Frequência de oscilação do wobble (rad/s). */
      wobbleOscFreq: 18.0,
      /** Amplitude de oscilação lateral durante o wobble (m/s). */
      wobbleLatVelAmp: 2.5,
      /** Amplitude de inclinação visual durante o wobble (rad). */
      wobbleLeanAmp: 0.24,
      /** Intensidade de tremor de câmera na investida. */
      shake: 0.58,
      /** Recuo de velocidade da viatura logo após acertar a investida. */
      policeRecoverSpeedOffset: 4.0,
      policeRecoverMinSpeed: 18,
    },
    /** Efeitos da derrubada final (`policeHits >= hitsToTakedown`). */
    takedown: {
      /** Cooldown (s) antes de nova viatura spawnar após derrubada. Aumentar dá mais respiro pós-queda. */
      respawnCooldownSec: 6.0,
      /** Recuo longitudinal (m) ao reposicionar o jogador após derrubada. */
      playerBackOffsetS: 18,
      /** Margem lateral (m) para escolher faixa livre no respawn. */
      respawnLaneMargin: 2.2,
      /** Deslocamento lateral (m) das candidatas de faixa livre no respawn. */
      respawnLaneProbeOffset: 3.0,
      /** Distância longitudinal (m) de trânsito checada para escolher faixa livre no respawn. */
      respawnTrafficCheckDist: 20,
      /** Duração do modo calmo pós-derrubada (s). */
      calmDurationSec: 2.8,
      /** Velocidade inicial do jogador ao retornar na pista (m/s). */
      respawnSpeed: 8,
      /** Invulnerabilidade pós-derrubada (s). */
      invulnSec: 2.2,
      /** Duração do hit-stop (congelamento de impacto) na derrubada (s). */
      hitStopSec: 0.15,
      /** Duração do glitch de câmera na derrubada (s). */
      crashGlitchSec: 0.28,
      /** Duração da curva de recuperação lenta pós-derrubada (s). */
      crashRecoverySec: 1.55,
      /** Limiar (s) da 1ª fase da curva de recuperação (mais pesada). */
      recoveryPhase1ThresholdSec: 1.0,
      recoveryPhase1AccelMult: 0.22,
      recoveryPhase2AccelBase: 0.35,
      recoveryPhase2AccelSpan: 0.65,
      recoveryPhase1SpeedMult: 0.3,
      recoveryPhase2SpeedBase: 0.38,
      recoveryPhase2SpeedSpan: 0.62,
      /** Intensidade do tremor de câmera na derrubada. */
      shake: 1.65,
      /** Parâmetros das viaturas que recuam após a derrubada. */
      retreatRamCooldownSec: 4.0,
      retreatContactCooldownSec: 2.0,
      retreatSpeed: 12,
      retreatBackBase: 26,
      retreatBackStep: 10,
      retreatBackMax: 65,
    },
    /** Efeito de esbarrão físico leve durante cooldown de contato ou viatura atordoada. */
    softBump: {
      playerSpeedMult: 0.96,
      shake: 0.24,
      bounceCooldownSec: 0.24,
    },
  },
  /** Colisão da viatura com trânsito civil e caminhões-rampa desalinhados. */
  trafficImpact: {
    penRatio: 0.9,
    latSepPad: 0.12,
    lonSepPad: 0.3,
    lonSepPadAlt: 0.25,
    latNudgeAlt: 0.45,
    impactLatVel: 2.8,
    speedMult: 0.46,
    minSpeed: 14,
    backPushS: 1.2,
    /** Duração do atordoamento da viatura ao bater no trânsito (s). Aumentar facilita fuga. */
    stunSec: 1.35,
    /** Janela de atraso por obstáculo (s) que facilita validar fuga. */
    obstacleDelaySec: 6.5,
    ramCooldownMinSec: 2.0,
    stunnedMaxSpeed: 18,
    stunnedLatVelDamp: 0.4,
    shakeDist: 28,
    shakeMag: 0.22,
    audioDist: 65,
    scoreBonus: 150,
    calloutCooldownSec: 3.0,
    /** Folga de altura (m) acima do veículo civil para viatura saltar por cima sem colidir. */
    airborneClearHeightPad: 0.25,
  },
  /** Colisão da viatura com rivais AI. */
  rivalImpact: {
    maxHeight: 1.45,
    hitDistS: 3.2,
    hitDistLat: 1.85,
    rivalPushLat: 1.35,
    rivalSpeedMult: 0.88,
    policePushLat: 0.9,
    policeLatVel: 2.4,
    policeSpeedMult: 0.62,
    policeMinSpeed: 18,
    stunSec: 1.1,
    obstacleDelaySec: 5.0,
    ramCooldownMinSec: 1.8,
    audioDist: 55,
    calloutCooldownSec: 2.2,
  },
  /** Salto da viatura em caminhões-rampa. */
  rampJump: {
    alignedWidthMult: 0.48,
    airDeckLengthMult: 0.52,
    deckStartMult: -0.52,
    deckEndMult: 0.55,
    deckHeightTol: 1.15,
    rearApproachCutMult: -0.1,
    launchU: 0.78,
    launchMinSpeed: 18,
    sweepLaunchOffsetMult: 0.36,
    sweepLaunchHalfLMult: 0.22,
    launchHeightMult: 0.92,
    launchVyMin: 9.6,
    launchVySpeedMult: 0.23,
    launchAirPitch: 0.26,
    launchSpeedBonus: 5.5,
    launchCapBonus: 6,
    cooldownSec: 2.6,
    misalignedHalfLMult: 0.92,
    misalignedHalfWMult: 0.96,
    gravity: 22.0,
    airPitchVyMult: 0.026,
    airPitchMin: -0.22,
    airPitchMax: 0.32,
    airPitchLerp: 6.5,
    groundHeightLerp: 18,
    groundPitchLerp: 12,
  },
  /** Separação entre duas viaturas (caso `maxActive > 1`). */
  pairSeparation: {
    usableCarriageMin: 2.6,
    minCenterGapRatio: 0.65,
    minCenterGapMax: 4.6,
    steerLongDist: 12.0,
    steerMarginTol: 0.35,
    steerStaggerRelS: 0.5,
    steerMinSpeed: 16,
    steerSpeedDrop: 6.5,
    physMinL: 5.4,
    physMinW: 2.75,
    physLatExtra: 0.05,
    physLatTol: 0.15,
    physLonExtra: 0.25,
    physMinSpeed: 14,
    physSpeedDrop: 3.0,
  },
  /** Distância de proximidade (m) para indicador no HUD e intensidade da sirene. */
  proximity: {
    hudActiveDist: 110,
    sirenMaxDist: 110,
  },
} as const;

/**
 * Calcula agressividade policial combinada (0..1) a partir de procurado e progresso da corrida.
 */
export function getPoliceAggression(wantedNorm: number, raceProgressNorm: number): number {
  return Math.max(
    0,
    Math.min(
      1,
      wantedNorm * POLICE_BALANCE.aggression.wantedWeight +
        raceProgressNorm * POLICE_BALANCE.aggression.progressWeight
    )
  );
}

/**
 * Mapeia agressividade (0..1) para a faixa policial discreta (1, 2 ou 3).
 */
export function getPoliceBand(policeAggression: number): PoliceBand {
  if (policeAggression >= POLICE_BALANCE.aggression.band3Threshold) return 3;
  if (policeAggression >= POLICE_BALANCE.aggression.band2Threshold) return 2;
  return 1;
}

/**
 * Fração normalizada [0, 1] dentro da faixa policial atual.
 */
export function getPoliceBandFraction(policeAggression: number, band: PoliceBand): number {
  const { band2Threshold, band3Threshold } = POLICE_BALANCE.aggression;
  if (band === 3) {
    return Math.min(1, (policeAggression - band3Threshold) / (1 - band3Threshold));
  }
  if (band === 2) {
    return Math.min(1, (policeAggression - band2Threshold) / (band3Threshold - band2Threshold));
  }
  return Math.min(1, policeAggression / band2Threshold);
}

/**
 * Retorna a referência estática (sem alocação) do bloco da faixa policial.
 */
export function getPoliceBandConfig(band: PoliceBand) {
  if (band === 3) return POLICE_BALANCE.bands.high;
  if (band === 2) return POLICE_BALANCE.bands.medium;
  return POLICE_BALANCE.bands.low;
}

/**
 * Tempo de reação lateral (s) da viatura para 3★, 4★ e 5★.
 */
export function getPoliceStarReactionSec(wantedStars: number): number {
  if (wantedStars >= 5) return POLICE_BALANCE.laneAndMedian.starReactionSec.stars5;
  if (wantedStars === 4) return POLICE_BALANCE.laneAndMedian.starReactionSec.stars4;
  return POLICE_BALANCE.laneAndMedian.starReactionSec.stars3;
}

// ============================================================================
// 3. HELICÓPTERO E SINALIZADORES (heliGroup / flares)
// ============================================================================

export const HELICOPTER_BALANCE = {
  /** Quantidade fixa de sinalizadores no pool. Aumentar permite mais sinalizadores simultâneos na pista. */
  flarePoolSize: 6,
  /** Movimento de patrulha longitudinal (-12m..+35m) e transição de túneis/viadutos. */
  patrol: {
    /** Deslocamento inicial à frente do jogador (m). */
    initialOffset: 22,
    /** Fase inicial da oscilação longitudinal (rad). */
    initialPhase: 0.5,
    /** Centro da oscilação longitudinal (11.5 ± 23.5 => -12m..+35m). */
    offsetCenter: 11.5,
    /** Amplitude da oscilação longitudinal (m). */
    offsetAmp: 23.5,
    /** Velocidade de fase da patrulha durante a corrida (rad/s). */
    phaseSpeedPlaying: 0.24,
    /** Velocidade de fase da patrulha na tela inicial/ambiente (rad/s). */
    phaseSpeedAmbient: 0.14,
    /** Taxa de interpolação do deslocamento longitudinal. */
    offsetLerpRate: 1.4,
    /** Altitude base de voo (m). */
    baseAlt: 17.5,
    /** Altitude alta ao subir em túneis (m). */
    highAlt: 31.0,
    /** Frequência e amplitude de flutuação vertical (rad/s, m). */
    hoverBobFreq: 2.1,
    hoverBobAmp: 1.1,
    /** Frequência e fração de meia-largura da pista no balanço lateral. */
    lateralSwayFreq: 0.95,
    lateralSwayRoadHalfMult: 0.44,
    /** Margem de antecedência de túnel para lógica de disparo e visual (m). */
    tunnelQueryLookahead: 55,
    tunnelMinEntranceDistToFire: 60,
    tunnelBlockedTimerMinSec: 1.2,
    visualTunnelLookahead: 50,
    exitPreposOffsetS: 26,
    exitDiveDurationSec: 0.65,
    exitPatrolOffset: 24,
    /** Folga ao sobrevoar pórticos e praças de pedágio (m). */
    overheadClearSpanPad: 44,
    overheadMinClimb: 4.5,
    overheadClearMargin: 6.5,
    /** Nível inicial do áudio do rotor. */
    initialAudioLevel: 0.85,
  },
  /** Holofote, varredura, travamento (`locking`) e cadência de disparos. */
  spotlightAndCadence: {
    /** Posição inicial do foco no solo à frente do jogador no reset (m). */
    initialGroundOffsetS: 26,
    /** Timer inicial antes de resetar na instância (s). */
    initialFieldTimerSec: 6.5,
    /** Atraso mínimo inicial pós-"JÁ!" para o primeiro travamento (s). Aumentar dá início mais calmo. */
    initialDelayMinSec: 2.5,
    /** Variação aleatória somada ao atraso inicial (s) -> 2.5s..3.8s. */
    initialDelaySpanSec: 1.3,
    /** Duração padrão inicial de `locking` (s). */
    defaultLockDurationSec: 0.85,
    /** Duração mínima do travamento visual antes de lançar sinalizador (s). Aumentar dá mais aviso. */
    lockDurationMinSec: 0.74,
    /** Variação aleatória do travamento (s) -> 0.74s..0.98s. */
    lockDurationSpanSec: 0.24,
    /** Taxa de rastreamento do holofote sobre o alvo durante `locking`. */
    lockTrackLerpRate: 10.5,
    /** Velocidade angular de varredura lateral do holofote durante a corrida (rad/s). */
    sweepSpeedPlaying: 1.45,
    /** Velocidade angular de varredura no menu/largada (rad/s). */
    sweepSpeedAmbient: 1.15,
    /** Parâmetros do ponto longitudinal varrido pelo holofote. */
    sweepOffsetPatrolMult: 0.45,
    sweepOffsetBase: 10,
    sweepOffsetMin: 4,
    /** Fração da meia-largura da pista coberta pela varredura do holofote. */
    sweepWidthRoadHalfMultPlaying: 0.76,
    sweepWidthRoadHalfMultAmbient: 0.72,
    /** Suavização do ponto do holofote no asfalto durante varredura. */
    sweepGroundLerpPlaying: 6.0,
    sweepGroundLerpAmbient: 5.0,
    /** Velocidade mínima do jogador (m/s) para o helicóptero iniciar um disparo. */
    minPlayerSpeedToFire: 18,
    /** Espera (s) para tentar novamente quando o pool de sinalizadores está cheio. */
    poolFullRetrySec: 0.6,
    /** Pesos de `heliIntensity` (0..1) que controlam a cadência de disparo. */
    intensityWantedWeight: 0.6,
    intensityProgressWeight: 0.4,
    /** Intervalo base (s) entre disparos com intensidade 0. Diminuir deixa disparos mais frequentes. */
    fireIntervalBaseSec: 6.0,
    /** Redução máxima do intervalo (s) quando `heliIntensity = 1` (6.0s -> 2.3s). */
    fireIntervalIntensityDropSec: 3.7,
    /** Fator mínimo e amplitude do jitter aleatório do intervalo (0.90..1.10 = ±10%). */
    fireIntervalJitterMin: 0.9,
    fireIntervalJitterSpan: 0.2,
    /** Piso absoluto (s) do intervalo entre disparos. */
    fireIntervalMinSec: 2.0,
    /** Respiro mínimo (s) concedido ao jogador após despiste ou derrubada policial. Aumentar dá mais folga. */
    breatherMinSec: 4.5,
    /** Variação aleatória do respiro pós-queda/fuga (s) -> 4.5s..5.5s. */
    breatherSpanSec: 1.0,
  },
  /** Seleção de alvo (jogador vs rivais próximos). */
  targeting: {
    /** Peso do nível de procurado na chance de mirar o jogador. */
    wantedWeight: 0.65,
    /** Peso do progresso da corrida na chance de mirar o jogador. */
    progressWeight: 0.35,
    /** Chance mínima de mirar o jogador no início da corrida com procurado 0 (45%). */
    playerChanceMin: 0.45,
    /** Chance máxima de mirar o jogador no fim da corrida com procurado alto (90%). */
    playerChanceMax: 0.9,
    /** Janela longitudinal (m) relativa ao jogador para um rival ser alvo elegível. */
    eligibleRivalRelSMin: -22,
    eligibleRivalRelSMax: 52,
    /** Distância máxima (m) para manter travamento em um rival antes de trocar para o jogador. */
    lockedRivalMaxDist: 75,
  },
  /** Disparo parabólico, tempo de voo, lead e queima no asfalto. */
  flare: {
    /** Tempo de voo parabólico do helicóptero até o asfalto (s). Aumentar dá mais tempo de leitura. */
    flightDurationSec: 1.25,
    /** Antecipação extra (s) multiplicada pela velocidade do alvo. */
    extraLeadSec: 0.56,
    /** Distância mínima de antecipação à frente do alvo (m). */
    extraLeadMinDist: 24,
    /** Distância máxima de antecipação à frente do alvo (m). */
    extraLeadMaxDist: 46,
    /** Margens laterais para manter o impacto no asfalto longe do canteiro e da borda (m). */
    medianMargin: 1.6,
    roadOuterMargin: 2.2,
    /** Variação lateral aleatória aplicada ao ponto de queda (m). */
    lateralJitterSpan: 0.4,
    /** Deslocamento vertical inicial abaixo do helicóptero (m) e altura do marcador no solo (m). */
    spawnOffsetY: 1.35,
    impactOffsetY: 0.08,
    /** Tempo que o sinalizador permanece aceso queimando no asfalto (s). Aumentar mantém perigo por mais tempo. */
    burnDurationSec: 2.1,
    /** Gravidade da parábola do sinalizador (m/s²). */
    gravity: 22.0,
    /** Cadência de fumaça durante o voo e queimando no solo (s). */
    smokeIntervalFlightSec: 0.045,
    smokeIntervalGroundSec: 0.095,
    /** Distância atrás do jogador (m) para desativar sinalizador já ultrapassado. */
    despawnBehindDist: -26,
    /** Fração de voo e altura máxima (m) a partir das quais o sinalizador já pode causar impacto no pouso. */
    touchdownFlightFrac: 0.85,
    touchdownMaxHeight: 1.1,
  },
  /** Raio de acerto, cooldown e efeitos de impacto no jogador. */
  playerImpact: {
    /** Altura máxima da moto (m) para ser atingida (permite pular por cima). */
    maxHeight: 1.35,
    /** Meia-extensão longitudinal de acerto (m). Aumentar torna mais difícil desviar. */
    hitHalfS: 2.0,
    /** Meia-largura lateral de acerto (m). */
    hitHalfLat: 1.65,
    /** Perda de barra de nitro ao acertar sinalizador (pontos). */
    turboLoss: 35,
    /** Multiplicador de velocidade do jogador ao acertar sinalizador (0.84 = -16%). */
    speedMult: 0.84,
    /** Tremor de câmera no impacto. */
    shake: 0.52,
    /** Ganho base de `pWanted` ao acertar sinalizador. */
    wantedGain: 11,
    /** Cooldown de imunidade do jogador contra outro sinalizador (s). */
    cooldownSec: 1.25,
  },
  /** Raio de acerto, cooldown e efeitos de impacto nos rivais. */
  rivalImpact: {
    maxHeight: 1.35,
    hitHalfS: 2.1,
    hitHalfLat: 1.65,
    /** Multiplicador instantâneo de velocidade do rival ao acertar sinalizador. */
    speedMult: 0.78,
    /** Duração (s) da penalidade contínua de velocidade no rival. */
    slowDurationSec: 1.35,
    /** Cooldown de imunidade do rival contra sinalizadores (s). */
    cooldownSec: 1.5,
    /** Perda de nitro do rival ao acertar sinalizador (pontos). */
    nitroLoss: 25,
  },
} as const;

/**
 * Calcula intensidade do helicóptero (0..1) usada para escalar cadência de sinalizadores.
 */
export function getHelicopterIntensity(wantedNorm: number, raceProgressNorm: number): number {
  return Math.max(
    0,
    Math.min(
      1,
      wantedNorm * HELICOPTER_BALANCE.spotlightAndCadence.intensityWantedWeight +
        raceProgressNorm * HELICOPTER_BALANCE.spotlightAndCadence.intensityProgressWeight
    )
  );
}

/**
 * Calcula probabilidade [0.45..0.90] de o helicóptero escolher o jogador em vez de um rival próximo.
 */
export function getHelicopterPlayerTargetChance(
  wantedNorm: number,
  raceProgressNorm: number
): number {
  const { wantedWeight, progressWeight, playerChanceMin, playerChanceMax } =
    HELICOPTER_BALANCE.targeting;
  const weight = Math.max(0, Math.min(1, wantedNorm * wantedWeight + raceProgressNorm * progressWeight));
  return playerChanceMin + (playerChanceMax - playerChanceMin) * weight;
}

// ============================================================================
// 4. OPONENTES AI (RivalAgent)
// ============================================================================

export const RIVALS_BALANCE = {
  /** Posições normalizadas das faixas na pista direita (mão normal). */
  rightLaneNorms: [4.4 / 17.2, 7.6 / 17.2, 10.8 / 17.2, 14.0 / 17.2] as readonly number[],
  /** Posições normalizadas das faixas na pista esquerda (contramão). */
  leftLaneNorms: [-13.4 / 17.2, -9.2 / 17.2, -5.0 / 17.2] as readonly number[],
  /** Estado inicial no grid e largada. */
  gridAndLaunch: {
    /** Barra inicial de nitro dos rivais (0..100). */
    initialNitro: 35,
    /** Cooldown inicial base de nitro no grid (s) e incremento por índice. */
    initialTurboCooldownBaseSec: 2.5,
    initialTurboCooldownStepSec: 0.9,
    /** Timers iniciais de troca de faixa e fase de oscilação. */
    initLaneTimerBaseSec: 0.8,
    initLaneTimerStepSec: 0.35,
    initLinePhaseStep: 1.37,
    gridLaneTimerBaseSec: 0.7,
    gridLaneTimerStepSec: 0.3,
    /** Multiplicador de largada sobre `PLAYER_LAUNCH_SPEED` (base + peso de `accelMod`). */
    launchSpeedBaseMult: 0.9,
    launchSpeedAccelModWeight: 0.12,
  },
  /** Rubber-banding discreto em 3 faixas (0% perto; +5%..+12% atrás; -5%..-10% à frente). */
  rubberBand: {
    /** Distância atrás do jogador (m) a partir da qual começa ajuda de recuperação. */
    behindStartGap: 55,
    /** Distância intermediária atrás (m) onde atinge +5%. */
    behindMidGap: 80,
    behindMidBoost: 0.05,
    /** Faixa adicional atrás (m) para escalar até o máximo de +12% (+0.05 + 0.07). */
    behindMaxSpan: 120,
    behindMaxExtraBoost: 0.07,
    /** Distância à frente do jogador (m) a partir da qual começa freio suave. */
    aheadStartLead: 75,
    /** Distância intermediária à frente (m) onde atinge -5%. */
    aheadMidLead: 105,
    aheadMidPenalty: 0.05,
    /** Faixa adicional à frente (m) para escalar até o mínimo de -10% (-0.05 - 0.05). */
    aheadMaxSpan: 125,
    aheadMaxExtraPenalty: 0.05,
    /** Suavização do multiplicador de rubber-band. */
    lerpRate: 1.4,
    /** Limiares que caracterizam rival na faixa "muito à frente" (bloqueia disparo de nitro/boost). */
    farAheadGapThreshold: -75,
    farAheadMultThreshold: 0.995,
    /** Distância à frente (`gap < -88`) que corta nitro ativo imediatamente. */
    nitroCutoffGap: -88,
  },
  /** Velocidade relativa, aceleração, curvas e penalidades de erro/sinalizador. */
  paceAndPhysics: {
    /** Ganho percentual de velocidade no nitro N1 (vermelho) e N2 (azul). */
    redSpeedBonus: 0.21,
    blueSpeedBonus: 0.39,
    /** Multiplicador de velocidade durante o bônus de pouso pós-rampa. */
    landingBoostSpeedMult: 1.08,
    /** Influência da inclinação (subida/descida) na velocidade-alvo do rival. */
    slopeMultWeight: 1.15,
    /** Perda máxima de velocidade em curvas fechadas e sensibilidade à curvatura. */
    curveDragCap: 0.08,
    curveDragSlope: 2.8,
    /** Fator de perda em curva por arquétipo (menor = faz curvas mais rápido). */
    curveFactor: {
      tecnico: 0.65,
      constante: 0.8,
      agressivo: 0.95,
    },
    /** Multiplicador de velocidade durante `mistakeTimer` (0.96 = -4%). */
    mistakeSpeedMult: 0.96,
    /** Multiplicador de velocidade durante `flareSlowTimer` (0.80 = -20%). */
    flareSlowSpeedMult: 0.8,
    /** Multiplicadores de aceleração sobre `PLAYER_BASE_NORMAL_ACCEL` no nitro e frenagem. */
    accelBoostRed: 1.56,
    accelBoostBlue: 2.08,
    decelMult: 1.25,
    /** Amostragem à frente (m) para detectar curvas e marcar `recentCurveTimer`. */
    curveLookahead: 24,
    recentCurveThreshold: 0.0022,
    recentCurveDurationSec: 1.6,
  },
  /** Recarga, regras de disparo e cooldowns de nitro N1/N2 dos rivais. */
  nitro: {
    /** Recarga passiva base de nitro por segundo. */
    passiveChargeRate: 1.8,
    /** Curvatura mínima para ativar bônus `driftNitro` do rival. */
    driftPerkMinCurv: 0.0018,
    /** Curvatura máxima permitida para disparar nitro em reta. */
    maxFireCurv: 0.0026,
    /** Limiar/custo de N1 (vermelho) e limiar de N2 (super azul, estritamente > 50). */
    level1MinNitro: 25,
    level1Cost: 25,
    level2MinNitro: 50,
    /** Barra cheia para o arquétipo `tecnico` disparar N2 mesmo sem recuperação. */
    tecnicoFullBarThreshold: 92,
    /** Fração da velocidade de cruzeiro abaixo da qual `tecnico` considera que precisa recuperar. */
    tecnicoRecoverySpeedMult: 0.96,
    /** Duração (s) e impulso (m/s) do nitro N1 (vermelho). */
    level1DurationSec: 0.76,
    level1SpeedImpulse: 4.5,
    /** Escala e fórmula de duração (s) e impulso (m/s) do Super Nitro N2 (azul). */
    level2DurationScale: 0.7,
    level2DurationBaseSec: 1.85,
    level2DurationPoolSec: 1.45,
    level2SpeedImpulse: 8.8,
    /** Cooldowns pós-nitro (s) por arquétipo para N1 (`red`) e N2 (`blue`). Aumentar reduz uso de turbo. */
    cooldowns: {
      agressivo: { red: 3.2, blue: 5.5 },
      tecnico: { red: 4.5, blue: 6.5 },
      constante: { red: 5.2, blue: 7.2 },
    },
  },
  /** Escaneamento de obstáculos, trânsito, contramão e linha de corrida. */
  steeringAndDodge: {
    /** Margens laterais em relação ao canteiro e à borda da pista (m). */
    medianEdgePad: 1.6,
    roadOuterPad: 1.6,
    /** Distância de antecipação para desvios por arquétipo (m). */
    lookDist: {
      tecnico: 74,
      constante: 60,
      agressivo: 50,
    },
    /** Folga lateral de desvio por arquétipo (m). */
    clearancePad: {
      tecnico: 1.45,
      constante: 1.25,
      agressivo: 1.05,
    },
    /** Altura mínima no ar (m) para ignorar carros civis abaixo. */
    airborneClearHeight: 1.2,
    oncomingExtraLookDist: 26,
    scanMinAhead: 1.2,
    truckExtraHalfW: 0.32,
    carHalfW: 1.35,
    truckExtraLookDist: 20,
    nearMissNitroRate: 6,
    nearMissMarginPad: 0.25,
    tollScanAhead: 120,
    tollIslandHalfWPad: 0.4,
    policeHalfW: 1.5,
    otherRivalScanMinS: 0.8,
    otherRivalScanMaxS: 28,
    otherRivalHeightDiff: 1.3,
    otherRivalHalfW: 1.35,
    otherRivalScanLook: 30,
    slowerRivalLatTol: 2.2,
    slowerRivalSpeedTol: 2.0,
    /** Contramão e aberturas no canteiro. */
    nearGapLookahead: 12,
    oncomingExitBlockedCount: 2,
    agressivoOncomingBlockedCount: 2,
    agressivoOncomingRandomChance: 0.35,
    agressivoOncomingTimerMinSec: 4.2,
    agressivoOncomingTimerSpanSec: 2.4,
    otherOncomingTimerSec: 2.5,
    /** Oscilação orgânica da linha preferida (anti-fila indiana) e busca de ápice. */
    preferredSpanOncoming: 0.2375,
    preferredSpanNormal: 0.3,
    swayAmp: {
      constante: 0.45,
      tecnico: 0.75,
      agressivo: 1.05,
    },
    swayFreq: {
      constante: 0.35,
      tecnico: 0.48,
      agressivo: 0.62,
    },
    apexCurvScale: 520,
    apexClamp: 2.1,
    apexMult: {
      tecnico: 1.15,
      constante: 0.65,
      agressivo: 0.9,
    },
    /** Pontuação de escolha de faixa livre. */
    laneScoreBlocked: -120,
    laneScoreOpen: 12,
    laneScorePrefWeightClose: 0.55,
    laneScorePrefWeightNormal: 1.0,
    laneScoreCurrWeightClose: 0.65,
    laneScoreCurrWeightNormal: 0.25,
    /** Velocidade lateral máxima base e ganho proporcional. */
    maxLatVelBase: 6.2,
    latGainBase: 2.8,
    airborneLatVelMult: 0.15,
    /** Timers de desvio e probabilidade de erro (`mistakeTimer`) por arquétipo. */
    dodgeLaneTimerTecnicoSec: 0.45,
    dodgeLaneTimerOtherSec: 0.6,
    recentDodgeDurationSec: 2.0,
    mistakeProb: {
      tecnico: 0.004,
      constante: 0.012,
      agressivo: 0.025,
    },
    mistakeDurationSec: 0.45,
    /** Espaço de cortesia lateral ao disputar lado a lado com o jogador. */
    yieldGapMax: -2,
    yieldGapMin: -16,
    yieldLatThreshold: 2.2,
    yieldOffset: 2.2,
    yieldLaneTimerSec: 0.55,
    /** Cadência de reavaliação da linha de cruzeiro por arquétipo (s). */
    cruiseLaneTimerBase: {
      constante: 1.45,
      tecnico: 1.05,
      agressivo: 0.85,
    },
    cruiseLaneTimerSpanSec: 0.7,
    prefBlockedTol: 1.8,
    /** Inclinação visual (lean) da moto rival. */
    leanMax: 0.56,
    leanVelScale: 0.072,
    leanLerp: 10,
  },
  /** Reação e chance de desvio dos rivais diante de sinalizadores do helicóptero. */
  flareReaction: {
    minAhead: 1.0,
    /** Constantes da rolagem determinística por par (rival, sinalizador). */
    rollFreqS: 0.137,
    rollRivalStep: 4.19,
    /** Probabilidade de reação antecipada por arquétipo. Aumentar faz rivais desviarem melhor. */
    reactChance: {
      tecnico: 0.82,
      constante: 0.74,
      agressivo: 0.66,
    },
    /** Distância de detecção antecipada (m) quando o teste de reação passa. */
    fullReactDist: {
      tecnico: 54,
      constante: 46,
      agressivo: 40,
    },
    /** Distância de reação tardia (m) quando o teste falha. */
    lateReactDist: 18,
    laneBlockDist: 1.95,
    evadeThreatDist: 2.25,
    evadeLerpRate: 6.5,
    evadeMinLaneTimerSec: 0.45,
  },
  /** Busca ativa de pickups de nitro e rampas (`seekingTarget`). */
  targetSeeking: {
    corridorTrafficExtraOncoming: 24,
    corridorTrafficExtraSame: 12,
    corridorPoliceExtra: 14,
    corridorRivalExtra: 6,
    corridorRivalMax: 32,
    corridorRivalLatTol: 1.55,
    corridorFlareExtra: 8,
    corridorFlareLatTol: 1.9,
    onRampMarginMult: 0.55,
    lookDist: {
      agressivo: 86,
      tecnico: 74,
      constante: 60,
    },
    maxDevFromCurrent: {
      agressivo: 6.8,
      tecnico: 4.8,
      constante: 3.0,
    },
    maxDevFromPref: {
      agressivo: 7.6,
      tecnico: 5.2,
      constante: 3.4,
    },
    corridorPad: {
      tecnico: 1.95,
      constante: 1.65,
      agressivo: 1.25,
    },
    reachLatMargin: 0.72,
    ramp: {
      tecnicoMaxCurv: 0.0024,
      minAhead: 8,
      extraLookDist: 14,
      minTimeToReachSec: 0.18,
      baseScore: {
        agressivo: 1.6,
        tecnico: 1.0,
        constante: 0.78,
      },
      scoreDevPad: 2.5,
      scoreAheadPad: 35,
    },
    pickup: {
      maxNitroToSeek: 92,
      tecnicoMaxCurv: 0.003,
      minAhead: 6,
      minTimeToReachSec: 0.15,
      lowNitroThreshold: 55,
      lowNitroMult: 1.25,
      highNitroMult: 0.92,
      baseScore: {
        agressivo: 1.38,
        tecnico: 1.1,
        constante: 0.88,
      },
      scoreDevPad: 2.0,
      scoreAheadPad: 25,
    },
  },
  /** Coleta de pickups, salto em rampas, bônus de pouso e contato entre motos. */
  pickupsRampsAndContact: {
    pickupMaxHeight: 2.2,
    pickupSweepHalfS: 2.8,
    pickupSweepHalfLat: 2.0,
    pickupCooldownSec: 2.5,
    pickupNitroGain: 25,
    pickupBoostVisualSec: 0.38,
    pickupPulseTimerSec: 0.42,
    rampDeckMarginMult: 0.52,
    rampLaunchU: 0.8,
    rampLaunchMinSpeed: 20,
    rampSweepLaunchOffsetMult: 0.36,
    rampSweepLaunchHalfLMult: 0.22,
    rampSweepLaunchHalfWMult: 0.55,
    rampCooldownSec: 3.5,
    rampLaunchVyMin: 10.0,
    rampLaunchVySpeedMult: 0.25,
    rampLaunchAirPitch: 0.28,
    rampNitroGain: 25,
    rampBoostVisualSec: 0.55,
    gravity: 22.0,
    airPitchVyMult: 0.028,
    airPitchMin: -0.22,
    airPitchMax: 0.32,
    airPitchLerp: 6,
    /** Bônus de velocidade e duração no pouso após rampa (ignorado se muito à frente). */
    landingSpeedCapMult: 1.2,
    landingSpeedBonus: 7.0,
    landingBoostDurationSec: 0.85,
    groundHeightLerp: 18,
    groundPitchLerp: 12,
    /** Separação lateral suave entre dois rivais lado a lado. */
    rivalSepDistS: 3.8,
    rivalSepDistLat: 2.0,
    rivalSepDistHeight: 1.2,
    rivalSepSpeed: 2.4,
    /** Contato elástico leve entre jogador e rival. */
    playerBounceDistS: 2.25,
    playerBounceDistLat: 1.2,
    playerBounceDistHeight: 1.2,
    playerBouncePushBase: 5.2,
    playerBounceArchPush: {
      agressivo: 1.5,
      tecnico: 0.9,
      constante: 1.1,
    },
    playerBouncePlayerLat: 0.42,
    playerBounceRivalLat: 0.48,
    playerBouncePlayerSpeedMult: 0.98,
    playerBounceShake: 0.22,
    playerBounceCooldownSec: 0.28,
  },
} as const;

/**
 * Calcula o multiplicador alvo de rubber-banding do rival com base no `gap = playerS - rivalS`.
 */
export function getRivalTargetRubberBand(gap: number): number {
  const rb = RIVALS_BALANCE.rubberBand;
  if (gap > rb.behindStartGap) {
    if (gap < rb.behindMidGap) {
      return 1.0 + rb.behindMidBoost * ((gap - rb.behindStartGap) / (rb.behindMidGap - rb.behindStartGap));
    }
    const t = Math.min(1, (gap - rb.behindMidGap) / rb.behindMaxSpan);
    return 1.0 + rb.behindMidBoost + rb.behindMaxExtraBoost * t;
  }
  if (gap < -rb.aheadStartLead) {
    const lead = -gap;
    if (lead < rb.aheadMidLead) {
      return 1.0 - rb.aheadMidPenalty * ((lead - rb.aheadStartLead) / (rb.aheadMidLead - rb.aheadStartLead));
    }
    const t = Math.min(1, (lead - rb.aheadMidLead) / rb.aheadMaxSpan);
    return 1.0 - rb.aheadMidPenalty - rb.aheadMaxExtraPenalty * t;
  }
  return 1.0;
}

// ============================================================================
// 5. GRAU / WHEELIE (mecânica opcional controlada por feature flag)
// ============================================================================

export const WHEELIE_BALANCE = {
  /** Liga/desliga geral da mecânica de Grau e da UI correspondente (teste A/B rápido). */
  enabled: true,
  /** Fração mínima da velocidade base normal (PLAYER_BASE_NORMAL_SPEED) para empinar (evita farmar parado). */
  minSpeedNorm: 0.32,

  // Ângulos e física de equilíbrio (escala normalizada 0..1)
  /** Taxa de subida do ângulo (norm/s) ao segurar o botão/tecla de Grau (cadenciada para dosagem precisa). */
  riseRate: 0.92,
  /** Taxa de descida suave do ângulo (norm/s) ao soltar o comando (toquinhos rápidos responsivos). */
  fallRate: 0.95,
  /** Amortecimento progressivo mínimo da subida ao se aproximar do topo da zona de equilíbrio. */
  sweetSpotRiseDamping: 0.56,
  /** Ângulo mínimo da zona segura que acumula recompensa de nitro. */
  sweetSpotMin: 0.32,
  /** Topo da zona segura ideal (acima entra em alerta). */
  sweetSpotMax: 0.78,
  /** Limiar de alerta (faíscas na rabeta e destaque vermelho no medidor). */
  highZoneWarning: 0.78,
  /** Ponto de queda ("virou no grau") ao ultrapassar o equilíbrio. */
  flipThreshold: 0.96,
  /** Janela de salvação (s) ao encostar no limite antes de derrubar a moto. */
  flipGraceSec: 0.24,
  /** Ângulo abaixo do qual a roda dianteira encosta no asfalto e conclui o grau. */
  settleThreshold: 0.04,
  /** Inclinação visual (rad) no início do sweetSpot (~28°). */
  visualPitchSweetMinRad: 0.49,
  /** Inclinação visual (rad) no topo do sweetSpot (~38°). */
  visualPitchSweetMaxRad: 0.66,
  /** Inclinação visual máxima da moto em radianos (~52°) na beira do flip. */
  visualPitchMaxRad: 0.91,
  /** Multiplicador de velocidade máxima enquanto equilibra limpo no sweetSpot (sem perda de velocidade). */
  sweetSpotSpeedMultiplier: 1.0,
  /** Multiplicador de velocidade máxima na zona vermelha (leve atrito ao raspar a rabeta). */
  dangerZoneSpeedMultiplier: 0.96,
  /** Oscilação/instabilidade base (norm/s) ao sustentar o grau. */
  instabilityBase: 0.18,
  /** Acréscimo de instabilidade por segundo sustentado (cresce de forma gradual em graus longos). */
  instabilityTimeScale: 0.085,
  /** Torque sutil proporcional à curvatura da pista (curvas fechadas desequilibram o grau). */
  curveTorqueFactor: 1.65,
  /** Instabilidade extra em alta velocidade (acima de `minSpeedNorm`). */
  highSpeedInstabilityBonus: 0.16,
  /** Multiplicador de agilidade lateral durante o grau (dificulta desviar de trânsito). */
  lateralControlMultiplier: 0.50,
  /** Puxada lateral extra proporcional à curvatura da pista durante o grau. */
  curveLateralPullFactor: 0.45,
  /** Velocidade de descida suave do grau quando o jogador ativa Nitro. */
  nitroLowerRate: 2.6,

  // Recompensa de nitro
  /** Tempo mínimo (s) na zona segura para premiar ao baixar a roda (anti-spam de toquinho). */
  minHoldForRewardSec: 0.65,
  /** Ganho base de nitro pendente por segundo na zona segura (conservador para não quebrar o ritmo). */
  baseNitroPerSec: 6.5,
  /** Fator de escalonamento por segundo extra sustentado (recompensa graus mais longos). */
  timeEscalationBonus: 0.35,
  /** Teto máximo de pontos de `pTurbo` concedidos por um único grau. */
  maxRewardPerWheelie: 26,
  /** Breve tolerância (s) ao oscilar fora da zona segura durante a dosagem. */
  landingGraceSec: 0.25,
  /** Ganho de procurado por segundo em grau (0 no primeiro teste A/B; pronto para ajuste futuro). */
  wantedGainPerSec: 0,

  // Regras de rampa / salto
  /** Multiplicador de controle do ângulo de grau enquanto a moto está no ar. */
  airControlMultiplier: 0.55,
  /** Limite máximo de `wheelieAngle` no pouso; acima disso dispara queda de grau. */
  airFlipPitchTolerance: 0.58,
  /** Bônus de estilo (pontos de nitro) ao entrar em rampa em grau e pousar nivelado limpo. */
  airLandingStyleBonus: 10,
  /** Congela o acúmulo contínuo de nitro pendente enquanto a moto estiver no ar. */
  freezeChargeWhileAirborne: true,

  // Punição de queda ("virou no grau")
  /** Duração (s) da curva breve de atraso/recuperação após virar no grau. */
  crashDelaySec: 0.95,
  /** Duração (s) do glitch breve de câmera na queda de grau. */
  crashGlitchSec: 0.22,
  /** Intensidade leve/média do tremor de câmera na queda de grau. */
  crashShake: 0.65,
  /** Multiplicador imediato de velocidade ao virar no grau. */
  crashSpeedMult: 0.42,
  /** Invulnerabilidade breve (s) após virar no grau. */
  crashInvulnSec: 1.15,
  /** Cooldown (s) antes de poder empinar novamente após uma falha. */
  crashCooldownSec: 1.6,
  /** Se verdadeiro, zera também o `pTurbo` existente além de perder o bônus pendente. */
  loseExistingNitroOnFail: true,
} as const;

/**
 * Calcula a taxa instantânea de acúmulo de nitro pendente (pontos/s) conforme o tempo sustentado.
 */
export function getWheelieNitroRate(holdTimeSec: number): number {
  const extraSec = Math.max(0, holdTimeSec - WHEELIE_BALANCE.minHoldForRewardSec);
  return WHEELIE_BALANCE.baseNitroPerSec * (1 + extraSec * WHEELIE_BALANCE.timeEscalationBonus);
}

