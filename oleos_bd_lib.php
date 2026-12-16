<?php
/**
 * Recebimento Drilling — Óleos em BALDE (BD) (v3.78.1).
 * Os óleos eram controlados em LITROS, mas o PC vem às vezes em litro e às vezes em balde, e a saída para as obras é por
 * balde: os relatórios ficavam divergentes. Aqui o item passa a ser controlado em BD (1 BD = 20 L por padrão):
 *   1) migração auditada (com backup): saldo, reservado, mínimo/máximo/ponto, custo médio e TODO o histórico de movimentos
 *      do item são convertidos (quantidade ÷ fator, custo × fator) — o valor em R$ não muda;
 *   2) daí em diante, entrada de PC em litro é convertida para BD sozinha (est_un_fator), e PC em balde entra direto.
 * Item que traz outro tamanho na descrição (ex.: "5,0 LT", "4 LTS") NÃO é convertido — fica na lista de ignorados.
 */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }
require_once __DIR__ . '/estoque_lib.php';

const OBD_FATOR = 20.0;

function obd_eh_litro(string $u): bool { return in_array(strtoupper(trim($u)), ['L', 'LT', 'LTS', 'LITRO', 'LITROS'], true); }
function obd_eh_oleo(string $d): bool {
    $d = strtoupper($d);
    if (preg_match('/DOT ?4|GASOLINA|DIESEL|ADITIVO|PARAFLU|FLUIDO|FILTRO|REVELADOR|PENETRANTE|DESENGRAX|LIMPA|SOLVENTE|AGUA|ÁGUA|TINTA/u', $d)) return false;
    return (bool)preg_match('/(^|\s)(OLEO|ÓLEO|LUBRAX|ISO ?VG|SAE|RIMULA|BRUTUS)\b|\d{1,2}W ?\d{2,3}/u', $d);
}
/** Tamanho de embalagem dito na descrição (litros), ou null. */
function obd_tam_desc(string $d): ?float {
    if (preg_match('/(\d+(?:[.,]\d+)?)\s*(?:LTS?|L|LITROS?)\b/iu', $d, $m)) return (float)str_replace(',', '.', $m[1]);
    return null;
}
/** Fator de conversão litro→unidade do item (>1 quando o item já foi migrado para BD). */
function est_un_fator(array $item, string $unidadeLinha): float {
    $f = (float)($item['fator_un'] ?? 0);
    if ($f > 1 && strtoupper((string)($item['unidade'] ?? '')) === 'BD' && obd_eh_litro($unidadeLinha)) return $f;
    return 1.0;
}

function obd_plano(array $db): array {
    $ok = []; $ign = [];
    foreach ($db['itens'] as $c => $it) {
        if (!empty($it['unificado_para']) || !empty($it['fator_un'])) continue;
        if (!obd_eh_litro((string)($it['unidade'] ?? '')) || !obd_eh_oleo((string)$it['descricao'])) continue;
        $tam = obd_tam_desc((string)$it['descricao']);
        $v = ['codigo' => (string)$c, 'descricao' => (string)$it['descricao'], 'unidade' => (string)$it['unidade'], 'saldo' => round((float)$it['saldo'], 4),
              'custo_medio' => round((float)($it['custo_medio'] ?? 0), 4), 'saldo_bd' => round((float)$it['saldo'] / OBD_FATOR, 4), 'custo_bd' => round((float)($it['custo_medio'] ?? 0) * OBD_FATOR, 4)];
        if ((float)($it['custo_medio'] ?? 0) > 150) { $v['motivo'] = 'custo R$ ' . round((float)$it['custo_medio'], 2) . ' por litro parece preço de balde — confira a unidade'; $ign[] = $v; }
        elseif ($tam !== null && abs($tam - OBD_FATOR) > 0.001) { $v['motivo'] = 'descrição fala em ' . $tam . ' L, não 20 L'; $ign[] = $v; } else $ok[] = $v;
    }
    return ['fator' => OBD_FATOR, 'itens' => $ok, 'ignorados' => $ign];
}

function obd_aplicar(array &$db, string $usuario): array {
    $plano = obd_plano($db);
    if (!$plano['itens']) est_fail('Nenhum óleo em litros para converter.', 409);
    // backup antes de qualquer mudança
    if (!is_dir(ESTOQUE_DIR)) @mkdir(ESTOQUE_DIR, 0750, true);
    $bk = ESTOQUE_DIR . '/estoque_antes_oleos_bd_' . date('Ymd_His') . '.json';
    if (!@copy(ESTOQUE_FILE, $bk)) est_fail('Não consegui gravar o backup em data/estoque/. Nada foi alterado.', 500);
    $F = OBD_FATOR; $cods = array_column($plano['itens'], 'codigo'); $set = array_flip($cods); $now = est_now();
    $q = fn($v) => round((float)$v / $F, 4);
    foreach ($cods as $c) {
        $it = &$db['itens'][$c];
        foreach (['saldo', 'reservado', 'minimo', 'maximo', 'ponto_pedido'] as $k) if (isset($it[$k])) $it[$k] = $q($it[$k]);
        if (isset($it['custo_medio'])) $it['custo_medio'] = round((float)$it['custo_medio'] * $F, 4);
        $it['unidade_origem'] = (string)$it['unidade']; $it['unidade'] = 'BD'; $it['fator_un'] = $F; $it['oleo_bd_em'] = $now;
        unset($it);
    }
    $conv = function (array &$m) use ($set, $q, $F) {
        if (!isset($set[$m['codigo'] ?? ''])) return false;
        foreach (['quantidade', 'saldo_anterior', 'saldo_posterior', 'saldo_alvo', 'qtd_sap', 'diferenca_inventario'] as $k) if (isset($m[$k]) && $m[$k] !== null && $m[$k] !== '') $m[$k] = $q($m[$k]);
        if (isset($m['custo_unitario']) && $m['custo_unitario'] !== null) $m['custo_unitario'] = round((float)$m['custo_unitario'] * $F, 4);
        $m['convertido_bd'] = true; return true;
    };
    $nm = 0;
    foreach ($db['movimentos'] as &$m) if ($conv($m)) $nm++;
    unset($m);
    foreach ($db['requisicoes'] as &$r) foreach (($r['movimentos'] ?? []) as $i => $_) { if ($conv($r['movimentos'][$i])) $nm++; }
    unset($r);
    foreach (($db['reservas'] ?? []) as $i => $rv) if (isset($set[$rv['codigo'] ?? ''])) $db['reservas'][$i]['quantidade'] = $q($rv['quantidade'] ?? 0);
    $db['oleos_bd'][] = ['em' => $now, 'por' => $usuario, 'fator' => $F, 'itens' => $cods, 'movimentos' => $nm, 'backup' => 'data/estoque/' . basename($bk)];
    return ['itens' => count($cods), 'movimentos' => $nm, 'backup' => 'data/estoque/' . basename($bk), 'ignorados' => $plano['ignorados']];
}
