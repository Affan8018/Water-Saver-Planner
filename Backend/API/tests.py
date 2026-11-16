from django.test import TestCase
from rest_framework.test import APIClient
from unittest.mock import Mock, patch

from .api import call_llm


class PlannerApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_health_check_returns_ok(self):
        response = self.client.get('/health/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'status': 'ok'})

    @patch('API.api.GROQ_KEY', 'groq-test-key')
    @patch('API.api.GROQ_MODEL', 'groq-test-model')
    @patch('API.api.GEMINI_KEY', 'gemini-test-key')
    @patch('API.api.GEMINI_MODEL', 'gemini-test-model')
    @patch('API.api.requests.post')
    def test_llm_prefers_groq_when_both_provider_keys_are_configured(self, post):
        response = Mock()
        response.json.return_value = {
            'choices': [{'message': {'content': '{"steps": []}'}}],
        }
        post.return_value = response

        result, info = call_llm('test prompt')

        self.assertEqual(result, {'steps': []})
        self.assertEqual(info['provider'], 'groq')
        self.assertEqual(info['model'], 'groq-test-model')
        self.assertEqual(post.call_count, 1)
        self.assertEqual(post.call_args.args[0], 'https://api.groq.com/openai/v1/chat/completions')
        self.assertEqual(post.call_args.kwargs['headers']['Authorization'], 'Bearer groq-test-key')

    @patch('API.api.GROQ_KEY', 'groq-test-key')
    @patch('API.api.GROQ_MODEL', 'groq-test-model')
    @patch('API.api.GEMINI_KEY', 'gemini-test-key')
    @patch('API.api.GEMINI_MODEL', 'gemini-test-model')
    @patch('API.api.requests.post')
    def test_llm_falls_back_to_gemini_after_groq_failure(self, post):
        groq_response = Mock(status_code=429, text='quota limit')
        groq_response.raise_for_status.side_effect = RuntimeError('request failed')
        gemini_response = Mock()
        gemini_response.json.return_value = {
            'candidates': [{'content': {'parts': [{'text': '{"steps": []}'}]}}],
        }
        post.side_effect = [groq_response, groq_response, gemini_response]

        result, info = call_llm('test prompt')

        self.assertEqual(result, {'steps': []})
        self.assertEqual(info['provider'], 'gemini')
        self.assertEqual(info['model'], 'gemini-test-model')
        self.assertIn('groq model=groq-test-model attempt=json: HTTP 429', info['failures'][0])
        self.assertNotIn('groq-test-key', str(info))

    def test_catalog_returns_crop_reference_and_costs(self):
        response = self.client.get('/api/catalog/')

        self.assertEqual(response.status_code, 200)
        crops = response.json()['crops']
        self.assertEqual(len(crops), 22)
        jowar = next(crop for crop in crops if crop['crop'] == 'Jowar (Sorghum)')
        self.assertEqual(jowar['water_limit_cubic_meters'], {'min': 320, 'max': 440})
        self.assertEqual(jowar['cultivation_cost_inr_per_acre'], 14000)

    @patch('API.views.get_advice', return_value=(None, {
        'ok': False,
        'provider': None,
        'model': None,
        'error': 'No test model configured',
        'failures': [],
    }))
    def test_plan_uses_backend_references_and_budget(self, _get_advice):
        response = self.client.post('/api/plan/', {
            'crop': 'Bajra',
            'acres': 1,
            'soil': 'Sandy loam',
            'sources': ['Canal'],
            'budget': 25000,
            'reserve_m3': 1000,
            'borewell': {},
            'pond': {},
        }, format='json')

        self.assertEqual(response.status_code, 200)
        plan = response.json()
        self.assertEqual(plan['mode'], 'backend')
        self.assertEqual(plan['water_budget']['need_m3'], 240)
        self.assertEqual(plan['water_budget']['budget_inr'], 25000)
        self.assertNotIn('estimated_storage_m3', plan['water_budget'])
        self.assertEqual(plan['rain'], {})
        self.assertTrue(plan['affordable_steps'])
        self.assertTrue(plan['not_affordable_steps'])
        self.assertEqual(plan['verdict'], 'viable')
        self.assertFalse(plan['advisor']['used_for_actions'])

    @patch('API.views.get_advice', return_value=({
        'summary': 'Use mulch to help hold moisture.',
        'steps': [{'method_id': 'mulching', 'reason': 'Cover bare soil to slow water loss.'}],
    }, {
        'ok': True,
        'provider': 'gemini',
        'model': 'gemini-test',
        'error': None,
        'failures': [],
    }))
    def test_plan_uses_llm_ranked_action_and_reports_model(self, get_advice):
        response = self.client.post('/api/plan/', {
            'crop': 'Bajra',
            'acres': 1,
            'soil': 'Sandy loam',
            'sources': ['Canal'],
            'budget': 50000,
            'reserve_m3': 1000,
            'borewell': {},
            'pond': {},
        }, format='json')

        self.assertEqual(response.status_code, 200)
        plan = response.json()
        self.assertEqual(plan['affordable_steps'][0]['method_id'], 'mulching')
        self.assertEqual(plan['affordable_steps'][0]['reason'], 'Cover bare soil to slow water loss.')
        self.assertEqual(plan['advisor']['provider'], 'gemini')
        self.assertEqual(plan['advisor']['model'], 'gemini-test')
        self.assertTrue(plan['advisor']['used_for_actions'])
        get_advice.assert_called_once()

    def test_plan_rejects_unknown_crops(self):
        response = self.client.post('/api/plan/', {
            'crop': 'imaginary crop',
            'acres': 1,
            'soil': 'Red',
            'sources': ['Rain-fed'],
            'budget': 1000,
        }, format='json')

        self.assertEqual(response.status_code, 400)
        self.assertIn('Unknown crop', response.json()['error'])

    @patch('API.views.get_advice', return_value=(None, {
        'ok': False,
        'provider': None,
        'model': None,
        'error': 'No test model configured',
        'failures': [],
    }))
    def test_plan_returns_pond_storage_without_treating_it_as_seasonal_reserve(self, _get_advice):
        response = self.client.post('/api/plan/', {
            'crop': 'Bajra',
            'acres': 1,
            'soil': 'Red',
            'sources': ['Farm pond'],
            'budget': 50000,
            'pond': {'len': 40, 'brd': 30, 'dep': 8, 'fill': 65},
        }, format='json')

        self.assertEqual(response.status_code, 200)
        water = response.json()['water_budget']
        self.assertAlmostEqual(water['pond_storage_m3'], 176.7, places=1)
        self.assertAlmostEqual(water['estimated_storage_m3'], 176.7, places=1)
        self.assertNotIn('reserve_m3', water)
        self.assertEqual(response.json()['verdict'], 'water_data_needed')
