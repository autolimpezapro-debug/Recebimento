<?php
/** Recebimento Drilling — rota biblioteca_dados (v3.78.1). Só leitura. Incluído por api.php depois do portão de permissões. */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }
require_once __DIR__ . '/biblioteca_lib.php';
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') respond(['ok' => false, 'error' => 'Biblioteca técnica é só consulta'], 405);
if ($action === 'biblioteca_dados') respond(['ok' => true] + bib_dados());
respond(['ok' => false, 'error' => 'Ação inválida'], 400);
