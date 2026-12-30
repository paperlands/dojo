import json
import sys
from pathlib import Path

from perfetto.trace_processor import TraceProcessor


def summarize(path):
    with TraceProcessor(trace=str(path)) as tp:
        def rows(sql):
            return [vars(row) for row in tp.query(sql)]

        marks = rows("""
            SELECT s.name, s.ts, th.upid
            FROM slice s JOIN thread_track tt ON s.track_id = tt.id
            JOIN thread th USING (utid)
            WHERE s.name IN ('dojo.orbit.start', 'dojo.orbit.end') ORDER BY s.ts
        """)
        if ([r['name'] for r in marks] != ['dojo.orbit.start', 'dojo.orbit.end']
                or marks[0]['upid'] != marks[1]['upid'] or marks[0]['ts'] >= marks[1]['ts']):
            raise ValueError(f'{path}: expected one ordered orbit window in one renderer')
        start, end, upid = marks[0]['ts'], marks[1]['ts'], marks[0]['upid']
        window = f's.ts >= {start} AND s.ts < {end}'
        spans = rows(f"""
            SELECT s.name, count(*) AS n,
                   round(sum(s.dur) / 1e6, 3) AS total_ms,
                   round(percentile(s.dur, 50) / 1e6, 3) AS p50_ms,
                   round(percentile(s.dur, 95) / 1e6, 3) AS p95_ms
            FROM slice s LEFT JOIN thread_track tt ON s.track_id = tt.id
            LEFT JOIN thread th USING (utid)
            LEFT JOIN process_track pt ON s.track_id = pt.id
            WHERE s.name GLOB 'dojo.*' AND s.name NOT IN ('dojo.orbit.start', 'dojo.orbit.end')
              AND s.dur >= 0
              AND coalesce(th.upid, pt.upid) = {upid} AND {window} AND s.ts + s.dur <= {end}
            GROUP BY s.name ORDER BY s.name
        """)
        span_by_name = {r['name']: r for r in spans}
        if not {'dojo.frame', 'dojo.cue-draw'}.issubset(span_by_name):
            raise ValueError(f'{path}: missing app timing spans')
        app_frames = max(1, span_by_name['dojo.frame']['n'])

        reporter = rows(f"""
            SELECT coalesce(extract_arg(s.arg_set_id, 'frame_reporter.state'),
                            extract_arg(s.arg_set_id, 'args.frame_reporter.state')) AS state,
                   coalesce(extract_arg(s.arg_set_id, 'frame_reporter.affects_smoothness'),
                            extract_arg(s.arg_set_id, 'args.frame_reporter.affects_smoothness')) AS affects_smoothness,
                   coalesce(extract_arg(s.arg_set_id, 'frame_reporter.reason'),
                            extract_arg(s.arg_set_id, 'args.frame_reporter.reason')) AS reason,
                   count(*) AS n
            FROM slice s JOIN process_track pt ON s.track_id = pt.id
            WHERE s.name = 'PipelineReporter' AND s.dur > 0 AND pt.upid = {upid} AND {window}
            GROUP BY state, affects_smoothness, reason ORDER BY state, affects_smoothness, reason
        """)

        gpu = rows(f"""
            SELECT s.name, count(*) AS n,
                   round(sum(s.dur) / 1e6, 3) AS slice_ms,
                   round(sum(s.dur) / 1e6 / {app_frames}, 3) AS ms_per_app_frame,
                   round(percentile(s.dur, 50) / 1e6, 3) AS p50_ms,
                   round(percentile(s.dur, 95) / 1e6, 3) AS p95_ms
            FROM slice s JOIN thread_track tt ON s.track_id = tt.id
            JOIN thread th USING (utid)
            WHERE th.name = 'CrGpuMain' AND s.dur > 0 AND {window}
              AND s.name IN ('GpuChannel::ExecuteDeferredRequest',
                             'RasterDecoderImpl::DoRasterCHROMIUM',
                             'RasterDecoderImpl::DoEndRasterCHROMIUM',
                             'SkiaOutputSurfaceImplOnGpu::SwapBuffers',
                             'WebGL')
            GROUP BY s.name ORDER BY s.name
        """)

        viz_cc = rows(f"""
            SELECT s.name, th.name AS thread, count(*) AS n,
                   round(sum(s.dur) / 1e6, 3) AS slice_ms,
                   round(sum(s.dur) / 1e6 / {app_frames}, 3) AS ms_per_app_frame,
                   round(percentile(s.dur, 50) / 1e6, 3) AS p50_ms,
                   round(percentile(s.dur, 95) / 1e6, 3) AS p95_ms
            FROM slice s JOIN thread_track tt ON s.track_id = tt.id
            JOIN thread th USING (utid)
            WHERE s.dur > 0 AND {window}
              AND s.name IN ('Display::DrawAndSwap',
                             'DirectRenderer::DrawFrame',
                             'LayerTreeHostImpl::PrepareToDraw')
            GROUP BY s.name, th.name ORDER BY s.name, th.name
        """)

        skia_gpu = rows(f"""
            WITH raster_spans AS (
                SELECT s.ts, s.ts + s.dur AS end_ts
                FROM slice s JOIN thread_track tt ON s.track_id = tt.id
                JOIN thread th USING (utid)
                WHERE th.name = 'CrGpuMain' AND s.dur > 0 AND {window}
                  AND s.name IN ('RasterDecoderImpl::DoRasterCHROMIUM',
                                 'RasterDecoderImpl::DoEndRasterCHROMIUM')
            )
            SELECT s.name, s.category, count(*) AS n,
                   round(sum(s.dur) / 1e6, 3) AS slice_ms,
                   round(sum(s.dur) / 1e6 / {app_frames}, 3) AS ms_per_app_frame,
                   round(percentile(s.dur, 50) / 1e6, 3) AS p50_ms,
                   round(percentile(s.dur, 95) / 1e6, 3) AS p95_ms
            FROM slice s JOIN thread_track tt ON s.track_id = tt.id
            JOIN thread th USING (utid)
            WHERE th.name = 'CrGpuMain' AND s.dur > 0 AND {window}
              AND (s.category LIKE '%skia%' OR s.category LIKE '%gpu%')
              AND s.name NOT IN ('GpuChannel::ExecuteDeferredRequest',
                                 'RasterDecoderImpl::DoRasterCHROMIUM',
                                 'RasterDecoderImpl::DoEndRasterCHROMIUM',
                                 'SkiaOutputSurfaceImplOnGpu::SwapBuffers',
                                 'WebGL')
              AND EXISTS (
                  SELECT 1 FROM raster_spans r
                  WHERE s.ts >= r.ts AND s.ts + s.dur <= r.end_ts
              )
            GROUP BY s.name, s.category ORDER BY slice_ms DESC LIMIT 25
        """)

        gpu_outside_raster = rows(f"""
            WITH raster_spans AS (
                SELECT s.ts, s.ts + s.dur AS end_ts
                FROM slice s JOIN thread_track tt ON s.track_id = tt.id
                JOIN thread th USING (utid)
                WHERE th.name = 'CrGpuMain' AND s.dur > 0 AND {window}
                  AND s.name IN ('RasterDecoderImpl::DoRasterCHROMIUM',
                                 'RasterDecoderImpl::DoEndRasterCHROMIUM')
            )
            SELECT s.name, s.category, count(*) AS n,
                   round(sum(s.dur) / 1e6, 3) AS slice_ms,
                   round(sum(s.dur) / 1e6 / {app_frames}, 3) AS ms_per_app_frame,
                   round(percentile(s.dur, 50) / 1e6, 3) AS p50_ms,
                   round(percentile(s.dur, 95) / 1e6, 3) AS p95_ms
            FROM slice s JOIN thread_track tt ON s.track_id = tt.id
            JOIN thread th USING (utid)
            WHERE th.name = 'CrGpuMain' AND s.dur > 0 AND {window}
              AND (s.category LIKE '%skia%' OR s.category LIKE '%gpu%')
              AND s.name NOT IN ('GpuChannel::ExecuteDeferredRequest',
                                 'RasterDecoderImpl::DoRasterCHROMIUM',
                                 'RasterDecoderImpl::DoEndRasterCHROMIUM',
                                 'SkiaOutputSurfaceImplOnGpu::SwapBuffers',
                                 'WebGL')
              AND NOT EXISTS (
                  SELECT 1 FROM raster_spans r
                  WHERE s.ts >= r.ts AND s.ts + s.dur <= r.end_ts
              )
            GROUP BY s.name, s.category ORDER BY slice_ms DESC LIMIT 15
        """)

        v8_gc = rows(f"""
            SELECT s.name, count(*) AS n,
                   round(sum(s.dur) / 1e6, 3) AS total_ms,
                   round(percentile(s.dur, 50) / 1e6, 3) AS p50_ms,
                   round(max(s.dur) / 1e6, 3) AS max_ms
            FROM slice s JOIN thread_track tt ON s.track_id = tt.id
            JOIN thread th USING (utid)
            WHERE th.upid = {upid} AND s.dur > 0 AND {window}
              AND s.name IN ('Scavenge', 'MinorGC', 'Mark-Compact', 'MajorGC', 'IncrementalMark-Compact')
            GROUP BY s.name ORDER BY total_ms DESC
        """)

        swaps = rows(f"""
            INCLUDE PERFETTO MODULE chrome.graphics_pipeline;
            SELECT CASE WHEN count(*) > 0 THEN
                count(DISTINCT CASE WHEN step = 'STEP_FINISH_BUFFER_SWAP' THEN display_trace_id END)
            END AS n
            FROM chrome_graphics_pipeline_display_frame_steps WHERE ts >= {start} AND ts < {end}
        """)[0]['n']

        raster_end = next((r for r in gpu if r['name'] == 'RasterDecoderImpl::DoEndRasterCHROMIUM'), None)
        raster_end_n = raster_end['n'] if raster_end else 0
        cue_active = span_by_name['dojo.cue-draw']['total_ms'] > 1.0
        coverage_ratio = round(raster_end_n / app_frames, 3)
        frame_normalization = dict(
            app_frames=app_frames,
            completed_display_swaps=swaps,
            gpu_raster_end_slices=raster_end_n,
            coverage_ratio=coverage_ratio,
            gpu_slice_coverage_warning=(cue_active and raster_end_n < app_frames - 1),
        )

        return dict(
            path=str(path),
            window_ms=round((end - start) / 1e6, 3),
            frame_normalization=frame_normalization,
            app_spans=spans,
            renderer_reporter_slices=reporter,
            gpu_thread_slices=gpu,
            viz_cc_slices=viz_cc,
            skia_gpu_slices=skia_gpu,
            gpu_outside_raster_slices=gpu_outside_raster,
            v8_gc_slices=v8_gc,
            completed_display_swaps=swaps,
        )


def summarize_memory(path):
    with TraceProcessor(trace=str(path)) as tp:
        checkpoints = [vars(row) for row in tp.query("""
            SELECT m.id AS checkpoint, m.timestamp AS ts, p.pid, p.name AS process,
                   n.path, n.size AS bytes, n.effective_size AS effective_bytes
            FROM memory_snapshot m JOIN process_memory_snapshot ps ON ps.snapshot_id = m.id
            JOIN process p USING (upid) JOIN memory_snapshot_node n ON n.process_snapshot_id = ps.id
            WHERE (p.name = 'GPU Process' AND n.path IN ('gpu', 'gpu/transfer_memory',
                    'gpu/shared_images', 'skia/gpu_resources'))
               OR (p.name = 'Renderer' AND n.size > 0 AND (
                    n.path IN ('blink_gc', 'v8', 'partition_alloc', 'cc', 'malloc')
                    OR n.path GLOB 'v8/main/heap/*'
                    OR n.path = 'v8/main/malloc'
               ))
            ORDER BY m.timestamp, p.name, p.pid, n.path
        """)]
        if not checkpoints:
            raise ValueError(f'{path}: no MemoryInfra checkpoints')
        return dict(path=str(path), memory_infra=checkpoints)


def compare_traces(base_path, curr_path, noise_pct=0.0, min_abs_ms=0.5):
    base = summarize(base_path)
    curr = summarize(curr_path)

    def metric_map(summary):
        out = {}
        for row in summary['app_spans']:
            out[f"app.{row['name']}.p50_ms"] = row['p50_ms']
        for row in summary['gpu_thread_slices']:
            short = row['name'].split('::')[-1]
            out[f"gpu.{short}.p50_ms"] = row['p50_ms']
            out[f"gpu.{short}.ms_per_app_frame"] = row['ms_per_app_frame']
        return out

    bmap, cmap = metric_map(base), metric_map(curr)
    rows = []
    threshold = max(abs(noise_pct), 1.0)
    for key in sorted(set(bmap) | set(cmap)):
        bv, cv = bmap.get(key), cmap.get(key)
        if bv is None or cv is None:
            continue
        delta = round(cv - bv, 3)
        delta_pct = round((delta / max(abs(bv), 1e-6)) * 100, 2)
        verdict = 'within-noise'
        if abs(delta_pct) > threshold and abs(delta) >= min_abs_ms:
            verdict = 'faster' if delta < 0 else 'slower'
        rows.append(dict(metric=key, baseline=bv, current=cv, delta=delta, delta_pct=delta_pct, threshold_pct=threshold, min_abs_ms=min_abs_ms, verdict=verdict))
    return dict(
        baseline=str(base_path),
        current=str(curr_path),
        noise_pct=noise_pct,
        min_abs_ms=min_abs_ms,
        baseline_frames=base['frame_normalization'],
        current_frames=curr['frame_normalization'],
        deltas=rows,
    )


if __name__ == '__main__':
    args = sys.argv[1:]
    native = '--memory' in args
    compare = '--compare' in args
    noise_pct = 0.0
    paths = []
    for arg in args:
        if arg in ('--memory', '--compare'):
            continue
        if arg.startswith('--noise-pct='):
            noise_pct = float(arg.split('=', 1)[1])
            continue
        paths.append(Path(arg))
    if compare:
        if len(paths) != 2:
            sys.exit('usage: orbit_trace_report.py --compare BASE_TRACE CURR_TRACE [--noise-pct=N]')
        print(json.dumps(compare_traces(paths[0], paths[1], noise_pct), indent=2))
    else:
        if not paths:
            sys.exit('usage: orbit_trace_report.py [--memory] TRACE [...]')
        read = summarize_memory if native else summarize
        print(json.dumps([read(path) for path in paths], indent=2))
