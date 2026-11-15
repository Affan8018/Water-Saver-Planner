from django.urls import path

from .views import core, planner_catalog, planner_plan

urlpatterns = [
    path('', core, name='core'),
    path('catalog/', planner_catalog, name='planner-catalog'),
    path('plan/', planner_plan, name='planner-plan'),
]
