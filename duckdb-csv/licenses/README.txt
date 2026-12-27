DuckDB-Wasm を入れたビルド（DUCKDB=1）に同梱する他者の著作物。既定の公開版には fflate だけが入る。

DuckDB-Wasm 1.32.0（DuckDB 1.4.3 を含む）
  Copyright 2018-2025 Stichting DuckDB Foundation。MIT License（duckdb.txt）。
  npm の @duckdb/duckdb-wasm から取得。npm の配布物にはライセンス全文が入っていないため、PyPI の公式ソース配布物（duckdb-1.4.3.tar.gz）のものを付けた。
  変更：JavaScript 部分を apache-arrow などと1つにまとめて縮めた（duckdb.js）。WASM は名前だけを .bin に変えた。
  DuckDB に含まれる第三者ソフトウェアは duckdb-third-party.txt。Mbed TLS は Apache License 2.0 と GPL-2.0-or-later のうち、Apache License 2.0 を選ぶ。

Apache Arrow JavaScript 17.0.0
  Apache License 2.0（apache-arrow.txt、apache-arrow-NOTICE.txt）。

flatbuffers 24.12.23
  Apache License 2.0（flatbuffers.txt）。

tslib
  Copyright (c) Microsoft Corporation. BSD Zero Clause License（tslib.txt）。

js-sha256 0.11.1
  Copyright (c) 2014-2025 Chen, Yi-Cyuan。MIT License（表示は duckdb.js の中）。

fflate 0.8.4
  MIT License（fflate.txt）。
