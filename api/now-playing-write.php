<?php
declare(strict_types=1);

require_once __DIR__ . DIRECTORY_SEPARATOR . "json-store.php";

header("Content-Type: application/json; charset=utf-8");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type");

if ($_SERVER["REQUEST_METHOD"] === "OPTIONS") {
    http_response_code(204);
    exit;
}

function respond(int $code, array $payload): void
{
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER["REQUEST_METHOD"] !== "POST") {
    header("Allow: POST, OPTIONS");
    respond(405, ["error" => "Method not allowed"]);
}

$raw = file_get_contents("php://input");
$payload = json_decode($raw ?? "", true);
if (!is_array($payload)) {
    respond(400, ["error" => "Invalid JSON payload"]);
}

$songId = trim((string)($payload["songId"] ?? ""));
$record = [
    "songId" => $songId,
    "updatedAt" => gmdate("c"),
];

$dataDir = dirname(__DIR__) . DIRECTORY_SEPARATOR . "data";
$dataFile = $dataDir . DIRECTORY_SEPARATOR . "now-playing.json";

try {
    json_store_with_lock($dataFile, function () use ($dataFile, $record) {
        json_store_write($dataFile, $record);
    });
} catch (Throwable $error) {
    respond(500, ["error" => "Unable to save now-playing state"]);
}

respond(200, [
    "ok" => true,
    "songId" => $songId,
    "updatedAt" => $record["updatedAt"],
]);
