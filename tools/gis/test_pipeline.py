import json
import math
import unittest
import han_pipeline as pipeline

class PipelineTests(unittest.TestCase):
    def test_origin_and_axes(self):
        self.assertEqual(pipeline.project(*pipeline.ORIGIN), [0.0, 0.0])
        self.assertGreater(pipeline.project(pipeline.ORIGIN[0] + 0.01, pipeline.ORIGIN[1])[0], 800)
        self.assertLess(pipeline.project(pipeline.ORIGIN[0], pipeline.ORIGIN[1] + 0.01)[1], -1100)

    def test_relation_way_reversal_and_open_rejection(self):
        rings, open_count = pipeline.stitch([[1, 2, 3], [1, 4, 3]])
        self.assertEqual(open_count, 0)
        self.assertEqual(set(rings[0]), {1, 2, 3, 4})
        self.assertEqual(pipeline.stitch([[1, 2], [3, 4]])[1], 2)

    def test_snapshot_coverage_and_topology(self):
        data = json.loads(pipeline.OUT.read_text())
        self.assertGreater(len(data['roads']), 1000)
        self.assertTrue(all(v > 0 for v in data['report']['bridges'].values()))
        self.assertEqual(data['report']['openWaterRings'], 0)
        self.assertTrue(any(w['name'] == '한강' for w in data['water']))
        by_id = {r['id']: r for r in data['roads']}
        for edge in data['graph']['edges']:
            road = by_id[edge['way']]
            self.assertEqual(edge['a'].split(':')[-1], str(road['layer']))
            self.assertEqual(edge['b'].split(':')[-1], str(road['layer']))
        for road in data['roads']:
            self.assertEqual(len(road['nodes']), len(road['points']))
            self.assertTrue(all(math.isfinite(n) for p in road['points'] for n in p))
        # The five bridges must retain their actual west-to-east order.
        xs = []
        for name in ['마포대교', '원효대교', '한강대교', '동작대교', '반포대교']:
            points = [p[0] for r in data['roads'] if name in r['bridgeName'] for p in r['points']]
            xs.append(sum(points) / len(points))
        self.assertEqual(xs, sorted(xs))

if __name__ == '__main__': unittest.main()
