<?php
declare(strict_types=1);

header("Content-Type: application/json; charset=utf-8");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, OPTIONS");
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

if ($_SERVER["REQUEST_METHOD"] !== "GET") {
    header("Allow: GET, OPTIONS");
    respond(405, ["error" => "Method not allowed"]);
}

$dataDir = dirname(__DIR__) . DIRECTORY_SEPARATOR . "data";
$transportFile = $dataDir . DIRECTORY_SEPARATOR . "transport.json";
$songsFile = $dataDir . DIRECTORY_SEPARATOR . "songs.json";

$transport = [];
if (is_file($transportFile)) {
    $decoded = json_decode((string)file_get_contents($transportFile), true);
    if (is_array($decoded)) {
        $transport = $decoded;
    }
}

$songId = trim((string)($transport["songId"] ?? ""));
$updatedAt = (string)($transport["updatedAt"] ?? "");
if ($updatedAt === "") {
    $updatedAt = gmdate("c");
}

if ($songId === "") {
    respond(200, [
        "title" => "",
        "artist" => "",
        "updatedAt" => $updatedAt,
    ]);
}

$songsPayload = [];
if (is_file($songsFile)) {
    $decodedSongs = json_decode((string)file_get_contents($songsFile), true);
    if (is_array($decodedSongs)) {
        if (isset($decodedSongs["songs"]) && is_array($decodedSongs["songs"])) {
            $songsPayload = $decodedSongs["songs"];
        } else {
            $songsPayload = $decodedSongs;
        }
    }
}

$match = null;
if (isset($songsPayload[$songId]) && is_array($songsPayload[$songId])) {
    $match = $songsPayload[$songId];
} else {
    foreach ($songsPayload as $id => $song) {
        if (!is_array($song)) {
            continue;
        }
        $syncId = (string)($song["syncId"] ?? "");
        if ($syncId !== "" && $syncId === $songId) {
            $match = $song;
            break;
        }
        if ((string)$id === $songId) {
            $match = $song;
            break;
        }
    }
}

if ($match === null) {
    respond(200, [
        "title" => "",
        "artist" => "",
        "updatedAt" => $updatedAt,
    ]);
}

respond(200, [
    "title" => trim((string)($match["title"] ?? "")),
    "artist" => trim((string)($match["artist"] ?? "")),
    "updatedAt" => $updatedAt,
]);
