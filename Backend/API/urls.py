from django.urls import path

from .views import *

urlpatterns = [
    path('', core, name='core'),
]
